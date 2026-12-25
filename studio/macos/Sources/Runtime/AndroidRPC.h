#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
// A single emulator stream writes RGBA pixels into this POSIX shared memory region.
@interface AndroidSharedImage : NSObject
@property(nonatomic, readonly) NSString *handle;
@property(nonatomic, readonly) const void *pixels;
- (nullable instancetype)initWithCapacity:(size_t)capacity;
- (void)unlinkHandle;
@end

// One reusable HTTP/2 connection per direction. Run requests serially off the UI thread.
@interface AndroidRPC : NSObject
- (instancetype)initWithPort:(uint16_t)port token:(NSString *)token;
- (NSInteger)request:(NSString *)method payload:(NSData *)payload receive:(BOOL (^)(NSData *message))receive;
- (void)cancel;
@end
NS_ASSUME_NONNULL_END
