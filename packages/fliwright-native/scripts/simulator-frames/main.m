// Standalone macOS probe. The private selectors are confined to this process.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <IOSurface/IOSurfaceObjC.h>
#include <signal.h>
#include <time.h>

@protocol SimulatorDisplay
- (IOSurface *)framebufferSurface;
- (id)state;
@end

@protocol SimulatorService
+ (id)sharedServiceContextForDeveloperDir:(NSString *)path error:(NSError **)error;
- (id)defaultDeviceSetWithError:(NSError **)error;
- (NSDictionary<NSUUID *, id> *)devicesByUDID;
- (NSString *)stateString;
- (id)io;
- (NSArray *)ioPorts;
- (id<SimulatorDisplay>)descriptor;
- (unsigned short)displayClass;
@end

static volatile sig_atomic_t stopped;
static void stopSampling(int signalNumber) {
    stopped = signalNumber;
}

static double nowMs(void) {
    return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6;
}

static void fail(NSString *message) {
    fprintf(stderr, "simulator-frames: %s\n", message.UTF8String);
    exit(1);
}

static void emit(NSDictionary *record) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:record options:NSJSONWritingWithoutEscapingSlashes error:nil];
    if (!json || fwrite(json.bytes, 1, json.length, stdout) != json.length ||
        putchar('\n') == EOF || fflush(stdout) != 0) {
        fail(@"Could not write observation.");
    }
}

static id connectDevice(NSString *developerDir, NSString *target, NSUUID **selected) {
    NSError *error = nil;
    NSBundle *framework = [NSBundle bundleWithPath:@"/Library/Developer/PrivateFrameworks/CoreSimulator.framework"];
    if (![framework loadAndReturnError:&error]) fail(error.localizedDescription ?: @"CoreSimulator unavailable.");
    Class service = NSClassFromString(@"SimServiceContext");
    if (![service respondsToSelector:@selector(sharedServiceContextForDeveloperDir:error:)]) {
        fail(@"Unsupported CoreSimulator service API.");
    }
    id context = [service sharedServiceContextForDeveloperDir:developerDir error:&error];
    id deviceSet = [context defaultDeviceSetWithError:&error];
    if (!deviceSet) fail(error.localizedDescription ?: @"Cannot open the Xcode device set.");
    NSDictionary *devices = [deviceSet devicesByUDID];
    NSUUID *requested = [[NSUUID alloc] initWithUUIDString:target];
    if (!requested && ![target isEqualToString:@"booted"]) fail(@"Expected a Simulator UDID or booted.");
    id device = nil;
    for (NSUUID *udid in devices) {
        if (requested && ![requested isEqual:udid]) continue;
        if (![[devices[udid] stateString] isEqualToString:@"Booted"]) continue;
        if (device) fail(@"Multiple booted simulators. Supply a UDID from xcrun simctl list devices booted.");
        device = devices[udid];
        *selected = udid;
    }
    if (!device) fail(@"No matching booted simulator.");
    return device;
}

static id<SimulatorDisplay> mainDisplay(id device) {
    for (id<SimulatorService> port in [[device io] ioPorts]) {
        id<SimulatorDisplay> display = [port descriptor];
        if ([(id)display respondsToSelector:@selector(framebufferSurface)] &&
            [[display state] displayClass] == 0) return display;
    }
    fail(@"Main framebuffer unavailable on this runtime.");
    return nil;
}

// Compare RGB samples with the last significant change, so slow changes accumulate.
enum { columns = 160, rows = 256, minPoints = 20, channelDelta = 18 };
typedef struct {
    size_t width, height;
    uint8_t rgb[rows][columns][3];
} Grid;

static void sample(IOSurface *surface, Grid *grid) {
    const uint8_t *pixels = surface.baseAddress;
    const size_t width = surface.width, height = surface.height, stride = surface.bytesPerRow;
    grid->width = width;
    grid->height = height;
    for (int y = 0; y < rows; y++) {
        const uint8_t *line = pixels + (2 * y + 1) * height / (2 * rows) * stride;
        for (int x = 0; x < columns; x++) {
            size_t col = (2 * x + 1) * width / (2 * columns);
            memcpy(grid->rgb[y][x], line + 4 * col, 3);
        }
    }
}

static BOOL differentColor(const uint8_t *a, const uint8_t *b) {
    return abs(a[0] - b[0]) > channelDelta || abs(a[1] - b[1]) > channelDelta ||
           abs(a[2] - b[2]) > channelDelta;
}

// A flat launch placeholder can stay still for seconds with only the system bars visible.
static BOOL hasContent(const Grid *grid) {
    const int inset = rows / 12;
    const uint8_t *reference = grid->rgb[inset][0];
    int count = 0;
    for (int y = inset; y < rows - inset; y++) {
        for (int x = 0; x < columns; x++) {
            if (differentColor(reference, grid->rgb[y][x]) && ++count >= minPoints) return YES;
        }
    }
    return NO;
}

// Return the bounding box of the changed cells in framebuffer pixels.
static CGRect difference(const Grid *current, const Grid *previous) {
    if (current->width != previous->width || current->height != previous->height) {
        return CGRectMake(0, 0, current->width, current->height);
    }
    int count = 0, left = columns, right = 0, top = rows, bottom = 0;
    for (int y = 0; y < rows; y++) {
        for (int x = 0; x < columns; x++) {
            if (!differentColor(current->rgb[y][x], previous->rgb[y][x])) continue;
            count++;
            left = MIN(left, x);
            right = MAX(right, x + 1);
            top = MIN(top, y);
            bottom = MAX(bottom, y + 1);
        }
    }
    if (count < minPoints) return CGRectNull;
    double dx = (double)current->width / columns, dy = (double)current->height / rows;
    return CGRectIntegral(CGRectMake(left * dx, top * dy, (right - left) * dx, (bottom - top) * dy));
}

static NSArray *pixelRect(CGRect rect) {
    return @[@(rect.origin.x), @(rect.origin.y), @(rect.size.width), @(rect.size.height)];
}

static NSString *saveJPEG(NSData *pixels, IOSurface *surface, NSString *directory, int sequence) {
    CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)pixels);
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = CGImageCreate(surface.width, surface.height, 8, 32, surface.bytesPerRow,
        space, kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst, provider, NULL, false, kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);
    CGDataProviderRelease(provider);
    if (!image) fail(@"Invalid framebuffer image.");
    NSString *path = [directory stringByAppendingPathComponent:[NSString stringWithFormat:@"%06d.jpg", sequence]];
    NSMutableData *jpeg = [NSMutableData data];
    CGImageDestinationRef destination = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)jpeg,
        CFSTR("public.jpeg"), 1, NULL);
    if (!destination) fail(@"JPEG encoder unavailable.");
    NSDictionary *options = @{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality: @0.82};
    CGImageDestinationAddImage(destination, image, (__bridge CFDictionaryRef)options);
    BOOL encoded = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    CGImageRelease(image);
    NSError *error = nil;
    if (!encoded || ![jpeg writeToFile:path options:NSDataWritingAtomic error:&error]) {
        fail(error.localizedDescription ?: @"JPEG encoding failed.");
    }
    return path;
}

static int integerOption(NSString *input, int maximum) {
    int value = input.intValue;
    if (value < 1 || value > maximum || ![input isEqualToString:@(value).stringValue]) {
        fail([NSString stringWithFormat:@"Expected an integer between 1 and %d.", maximum]);
    }
    return value;
}

static void observe(id device, NSUUID *udid, int seconds, int rate, double started) {
    id<SimulatorDisplay> display = mainDisplay(device);
    const BOOL eventsOnly = getenv("FLIWRIGHT_FRAME_EVENTS_ONLY") != NULL;
    NSString *directory = [NSTemporaryDirectory() stringByAppendingPathComponent:
        [@"fliwright-frames-" stringByAppendingString:NSUUID.UUID.UUIDString]];
    NSError *error = nil;
    if (![NSFileManager.defaultManager createDirectoryAtPath:directory withIntermediateDirectories:NO
        attributes:@{NSFilePosixPermissions: @0700} error:&error]) fail(error.localizedDescription);

    // Keep only the latest sample, the motion baseline and the last published grid.
    static Grid current, lastChange, published;
    const double interval = 1000.0 / rate, quietMs = 150;
    double next = nowMs(), start = next, lastMotion = start;
    BOOL pending = NO;
    int sequence = 0, images = 0, changed = 0, quietSamples = 0;
    NSMutableArray<NSNumber *> *times = [NSMutableArray array];
    emit(@{@"event": @"ready", @"udid": udid.UUIDString, @"directory": directory,
           @"targetHz": @(rate), @"quietMs": @(quietMs), @"setupMs": @(start - started)});

    while (!stopped && nowMs() < start + seconds * 1000) {
        @autoreleasepool {
            if (![[device stateString] isEqualToString:@"Booted"]) fail(@"Simulator disconnected.");
            double began = nowMs();
            IOSurface *surface = [display framebufferSurface];
            if (!surface || surface.pixelFormat != 'BGRA' || surface.bytesPerElement != 4 ||
                !surface.width || !surface.height || surface.bytesPerRow < surface.width * 4) {
                fail(@"Expected a live BGRA framebuffer.");
            }
            if ([surface lockWithOptions:kIOSurfaceLockReadOnly seed:NULL] != 0) fail(@"Framebuffer lock failed.");
            if (!surface.baseAddress) fail(@"Framebuffer has no mapped pixels.");
            double captured = nowMs();
            sequence++;
            sample(surface, &current);
            CGRect box = difference(&current, &lastChange);
            BOOL motion = !CGRectIsNull(box);
            BOOL beganChange = motion && !pending;
            if (motion) {
                lastChange = current;
                lastMotion = captured;
                quietSamples = 0;
                pending = YES;
                changed++;
            } else {
                quietSamples++;
            }
            double sampled = nowMs();
            NSData *copy = nil;
            NSString *ignored = nil;
            CGRect candidateRect = CGRectNull;
            if (pending && quietSamples >= 2 && captured - lastMotion >= quietMs) {
                pending = NO;
                candidateRect = difference(&current, &published);
                if (!hasContent(&current)) {
                    ignored = @"uniform-interior";
                } else if (CGRectIsNull(candidateRect)) {
                    ignored = @"unchanged";
                } else {
                    // Freeze the same sampled frame before unlocking. Encode outside the lock.
                    if (!eventsOnly) copy = [NSData dataWithBytes:surface.baseAddress length:surface.bytesPerRow * surface.height];
                    published = current;
                }
            }
            [surface unlockWithOptions:kIOSurfaceLockReadOnly seed:NULL];
            [times addObject:@(sampled - began)];
            if (beganChange || (eventsOnly && motion)) {
                emit(@{@"event": @"change", @"seq": @(sequence), @"atMs": @(captured - start),
                       @"rect": pixelRect(box)});
            }
            if (ignored) {
                emit(@{@"event": @"ignored", @"seq": @(sequence), @"atMs": @(captured - start), @"reason": ignored});
            } else if (eventsOnly && !CGRectIsNull(candidateRect)) {
                emit(@{@"event": @"stable", @"seq": @(sequence), @"atMs": @(captured - start),
                       @"rect": pixelRect(candidateRect), @"quietMs": @(captured - lastMotion)});
            }
            if (copy) {
                NSString *path = saveJPEG(copy, surface, directory, sequence);
                images++;
                emit(@{@"event": @"candidate", @"seq": @(sequence), @"atMs": @(captured - start),
                       @"width": @(current.width), @"height": @(current.height), @"path": path,
                       @"rect": pixelRect(candidateRect),
                       @"quietMs": @(captured - lastMotion), @"saveMs": @(nowMs() - sampled)});
            }
            // Drop overdue slots instead of processing a backlog of stale frames.
            do { next += interval; } while (next < nowMs());
            double remaining = MIN(next, start + seconds * 1000) - nowMs();
            if (remaining > 0 && !stopped) [NSThread sleepForTimeInterval:remaining / 1000];
        }
    }
    double elapsed = nowMs() - start;
    if (sequence == 0) return;
    [times sortUsingSelector:@selector(compare:)];
    emit(@{@"event": @"summary", @"seconds": @(elapsed / 1000), @"samples": @(sequence),
           @"sampleHz": @(1000 * sequence / elapsed), @"changedSamples": @(changed), @"images": @(images),
           @"sampleP50Ms": times[(sequence - 1) / 2], @"sampleP95Ms": times[(sequence * 95 - 1) / 100]});
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 5) fail(@"Use run.sh --help for usage.");
        signal(SIGINT, stopSampling);
        signal(SIGTERM, stopSampling);
        @try {
            double started = nowMs();
            int seconds = integerOption(@(argv[3]), 300);
            int rate = integerOption(@(argv[4]), 30);
            NSUUID *udid = nil;
            id device = connectDevice(@(argv[1]), @(argv[2]), &udid);
            observe(device, udid, seconds, rate, started);
        } @catch (NSException *exception) {
            fail([NSString stringWithFormat:@"Simulator API error: %@", exception.reason]);
        }
    }
    return 0;
}
