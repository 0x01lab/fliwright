#import <AppKit/AppKit.h>
@class IOSurface;

NS_ASSUME_NONNULL_BEGIN
@interface AppleSimulator : NSObject
- (nullable instancetype)initWithDeveloperDirectory:(NSString *)directory identifier:(NSString *)identifier;
@property(nonatomic, readonly, nullable) IOSurface *surface;
- (void)observeFrames:(void (^)(void))callback;
- (void)stopObservingFrames;
@property(nonatomic, readonly) BOOL supportsInput;
- (BOOL)touch:(CGPoint)point event:(NSEventType)event;
- (BOOL)press:(uint32_t)usage down:(BOOL)down;
- (BOOL)pressHome;
- (BOOL)rotateLeft:(BOOL)landscape;
@end
NS_ASSUME_NONNULL_END
