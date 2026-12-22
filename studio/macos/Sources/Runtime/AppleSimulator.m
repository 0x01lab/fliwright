#import "AppleSimulator.h"
#import <dlfcn.h>

// Xcode supplies these APIs at runtime. Keep all private selectors and message ownership here.
@protocol SimulatorService <NSObject>
+ (id)sharedServiceContextForDeveloperDir:(NSString *)path error:(NSError **)error;
- (id)defaultDeviceSetWithError:(NSError **)error;
- (NSDictionary<NSUUID *, id> *)devicesByUDID;
- (NSString *)stateString;
- (id)io;
- (NSArray *)ioPorts;
- (id)descriptor;
- (id)state;
- (unsigned short)displayClass;
- (IOSurface *)framebufferSurface;
- (void)registerScreenCallbacksWithUUID:(NSUUID *)token callbackQueue:(dispatch_queue_t)queue
                          frameCallback:(void (^)(void))frame surfacesChangedCallback:(void (^)(id, id))surfaces
              propertiesChangedCallback:(void (^)(id))properties;
- (void)unregisterScreenCallbacksWithUUID:(NSUUID *)token;
- (instancetype)initWithDevice:(id)device error:(NSError **)error;
- (void)sendWithMessage:(void *)message freeWhenDone:(BOOL)release completionQueue:(dispatch_queue_t)queue
             completion:(void (^)(NSError *))completion;
@end

typedef void *(*MouseMessage)(CGPoint *, CGPoint *, uint32_t, NSUInteger, CGSize, uint32_t);
typedef void *(*KeyMessage)(uint32_t, uint32_t);

@implementation AppleSimulator {
    id<SimulatorService> _device, _display, _client;
    NSUUID *_frameToken;
    void *_kit;
    MouseMessage _mouse;
    KeyMessage _key;
}

- (instancetype)initWithDeveloperDirectory:(NSString *)directory identifier:(NSString *)identifier {
    self = [super init];
    if (!self) return nil;
    @try {
        NSBundle *core = [NSBundle bundleWithPath:@"/Library/Developer/PrivateFrameworks/CoreSimulator.framework"];
        if (![core load]) return nil;
        Class service = NSClassFromString(@"SimServiceContext");
        id<SimulatorService> context = [service sharedServiceContextForDeveloperDir:directory error:NULL];
        id<SimulatorService> devices = [context defaultDeviceSetWithError:NULL];
        _device = devices.devicesByUDID[[[NSUUID alloc] initWithUUIDString:identifier]];
        if (![_device.stateString isEqualToString:@"Booted"]) return nil;
        id<SimulatorService> io = _device.io;
        for (id<SimulatorService> port in io.ioPorts) {
            id<SimulatorService> display = port.descriptor;
            if ([display respondsToSelector:@selector(framebufferSurface)] &&
                [(id<SimulatorService>)display.state displayClass] == 0) {
                _display = display;
                break;
            }
        }
        NSString *kit = [directory stringByAppendingPathComponent:@"Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit"];
        _kit = dlopen(kit.fileSystemRepresentation, RTLD_LOCAL | RTLD_NOW);
        if (_kit) {
            _mouse = (MouseMessage)dlsym(_kit, "IndigoHIDMessageForMouseNSEvent");
            _key = (KeyMessage)dlsym(_kit, "IndigoHIDMessageForKeyboardArbitrary");
            Class client = NSClassFromString(@"SimulatorKit.SimDeviceLegacyHIDClient");
            _client = [[client alloc] initWithDevice:_device error:NULL];
        }
    } @catch (NSException *exception) {
        return nil;
    }
    return self;
}

- (void)dealloc {
    [self stopObservingFrames];
    _client = nil;
    if (_kit) dlclose(_kit);
}

- (void)observeFrames:(void (^)(void))callback {
    @try {
        if (![_display respondsToSelector:@selector(registerScreenCallbacksWithUUID:callbackQueue:frameCallback:surfacesChangedCallback:propertiesChangedCallback:)] ||
            ![_display respondsToSelector:@selector(unregisterScreenCallbacksWithUUID:)]) return;
        _frameToken = NSUUID.UUID;
        [_display registerScreenCallbacksWithUUID:_frameToken callbackQueue:dispatch_get_main_queue()
                                    frameCallback:callback surfacesChangedCallback:^(id surface, id mask) { callback(); }
                        propertiesChangedCallback:^(id properties) {}];
    } @catch (NSException *exception) {
        [self stopObservingFrames];
    }
}

- (void)stopObservingFrames {
    if (!_frameToken) return;
    @try {
        [_display unregisterScreenCallbacksWithUUID:_frameToken];
    } @catch (NSException *exception) {
        // The display proxy may already be gone on device shutdown.
    }
    _frameToken = nil;
}

- (IOSurface *)surface {
    @try {
        return [_device.stateString isEqualToString:@"Booted"] ? _display.framebufferSurface : nil;
    } @catch (NSException *exception) {
        return nil;
    }
}

- (BOOL)supportsInput {
    return _mouse && _key && [_client respondsToSelector:@selector(sendWithMessage:freeWhenDone:completionQueue:completion:)];
}

- (BOOL)send:(void *)message {
    if (!message) return NO;
    [_client sendWithMessage:message freeWhenDone:YES completionQueue:dispatch_get_main_queue() completion:^(NSError *error) {
        if (error) NSLog(@"Simulator input failed: %@", error.localizedDescription);
    }];
    return YES;
}

- (BOOL)touch:(CGPoint)point event:(NSEventType)event {
    // The main digitizer takes coordinates relative to the supplied screen size.
    return self.supportsInput && [self send:_mouse(&point, NULL, 0x32, event, CGSizeMake(1, 1), 0)];
}

- (BOOL)press:(uint32_t)usage down:(BOOL)down {
    return self.supportsInput && [self send:_key(usage, down ? 1 : 2)];
}
@end
