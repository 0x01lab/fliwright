#import "AppleSimulator.h"
#import <dlfcn.h>
#import <mach/mach.h>

// Xcode supplies these APIs at runtime. Keep all private selectors and message ownership here.
@protocol SimulatorService <NSObject>
+ (id)sharedServiceContextForDeveloperDir:(NSString *)path error:(NSError **)error;
- (id)defaultDeviceSetWithError:(NSError **)error;
- (NSDictionary<NSUUID *, id> *)devicesByUDID;
- (NSString *)stateString;
- (id)io;
- (mach_port_t)lookup:(NSString *)name error:(NSError **)error;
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
typedef void *(*ButtonMessage)(uint32_t, uint32_t, uint32_t);

@implementation AppleSimulator {
    id<SimulatorService> _device, _display, _client;
    NSUUID *_frameToken;
    void *_kit;
    MouseMessage _mouse;
    KeyMessage _key;
    ButtonMessage _button;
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
            _button = (ButtonMessage)dlsym(_kit, "IndigoHIDMessageForButton");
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

- (BOOL)pressHome {
    // SimulatorKit system button (Home), press then release on the main display.
    const uint32_t home = 0, target = 0x33;
    return self.supportsInput && _button && [self send:_button(home, 1, target)] && [self send:_button(home, 2, target)];
}

- (BOOL)rotateLeft:(BOOL)landscape {
    // Simulator's GSEvent orientation message is scoped to the selected SimDevice.
    // The underlying framebuffer and digitizer stay in natural orientation.
    if (![_device respondsToSelector:@selector(lookup:error:)]) return NO;
    @try {
        mach_port_t port = [_device lookup:@"PurpleWorkspacePort" error:NULL];
        if (!MACH_PORT_VALID(port)) return NO;
        struct {
            mach_msg_header_t header;
            uint32_t eventType, reserved[11], payloadSize, orientation;
        } event = {
            .header = { .msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0),
                        .msgh_size = sizeof(event), .msgh_remote_port = port, .msgh_id = 123 },
            .eventType = 0x20000 | 50, .payloadSize = sizeof(uint32_t), .orientation = landscape ? 3 : 1
        };
        mach_msg_return_t result = mach_msg(&event.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT,
                                             sizeof(event), 0, MACH_PORT_NULL, 20, MACH_PORT_NULL);
        mach_port_deallocate(mach_task_self(), port);
        return result == MACH_MSG_SUCCESS;
    } @catch (NSException *exception) {
        return NO;
    }
}
@end
