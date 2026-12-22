#import "AndroidRPC.h"
#import <curl/curl.h>
#import <sys/mman.h>
#import <fcntl.h>
#import <unistd.h>

@implementation AndroidSharedImage {
    size_t _capacity;
    BOOL _linked;
}

- (instancetype)initWithCapacity:(size_t)capacity {
    if (!(self = [super init])) return nil;
    // Darwin limits POSIX shm names to 31 bytes. Never reuse an existing object.
    _handle = [@"/fw-" stringByAppendingString:[NSUUID.UUID.UUIDString substringToIndex:26]];
    int fd = shm_open(_handle.UTF8String, O_CREAT | O_EXCL | O_RDWR, 0600);
    if (fd < 0) return nil;
    _linked = YES;
    if (ftruncate(fd, (off_t)capacity) == 0) {
        _pixels = mmap(NULL, capacity, PROT_READ, MAP_SHARED, fd, 0);
    }
    close(fd);
    if (!_pixels || _pixels == MAP_FAILED) return nil;
    _capacity = capacity;
    return self;
}

- (void)unlinkHandle {
    if (_linked && shm_unlink(_handle.UTF8String) == 0) _linked = NO;
}

- (void)dealloc {
    [self unlinkHandle];
    if (_capacity) munmap((void *)_pixels, _capacity);
}
@end

// The system libcurl handles HTTP/2 flow control, HPACK and connection reuse.
// The local emulator speaks gRPC over loopback with HTTP/2 prior knowledge.
@interface AndroidRPC ()
@property(atomic) BOOL cancelled;
@end

@implementation AndroidRPC {
    CURL *_client;
    struct curl_slist *_headers;
    NSString *_base;
    BOOL (^_receive)(NSData *);
    NSMutableData *_message;
    uint8_t _prefix[5];
    size_t _prefixCount, _remaining;
    NSInteger _status;
    BOOL _received;
    NSTimeInterval _deadline;
}

@synthesize cancelled = _cancelled;

- (instancetype)initWithPort:(uint16_t)port token:(NSString *)token {
    if ((self = [super init])) {
        _base = [NSString stringWithFormat:@"http://127.0.0.1:%u/android.emulation.control.EmulatorController/", port];
        _headers = curl_slist_append(NULL, "content-type: application/grpc");
        _headers = curl_slist_append(_headers, "te: trailers");
        _headers = curl_slist_append(_headers, [[@"authorization: Bearer " stringByAppendingString:token] UTF8String]);
        _client = curl_easy_init();
    }
    return self;
}

- (void)dealloc {
    if (_client) curl_easy_cleanup(_client);
    curl_slist_free_all(_headers);
}

- (void)cancel { self.cancelled = YES; }

static int progress(void *context, curl_off_t total, curl_off_t got, curl_off_t uploading, curl_off_t sent) {
    AndroidRPC *rpc = (__bridge AndroidRPC *)context;
    return rpc.cancelled || (!rpc->_received && NSProcessInfo.processInfo.systemUptime > rpc->_deadline);
}

static size_t header(char *data, size_t size, size_t count, void *context) {
    AndroidRPC *rpc = (__bridge AndroidRPC *)context;
    size_t length = size * count;
    if (length > 12 && !strncasecmp(data, "grpc-status:", 12)) {
        NSString *value = [[NSString alloc] initWithBytes:data + 12 length:length - 12 encoding:NSASCIIStringEncoding];
        rpc->_status = value.integerValue;
    }
    return length;
}

// A callback may contain any fraction of a prefix, payload, or multiple messages.
static size_t body(char *data, size_t size, size_t count, void *context) {
    AndroidRPC *rpc = (__bridge AndroidRPC *)context;
    size_t left = size * count;
    while (left) {
        if (rpc.cancelled) return 0;
        if (rpc->_prefixCount < 5) {
            size_t n = MIN(5 - rpc->_prefixCount, left);
            memcpy(rpc->_prefix + rpc->_prefixCount, data, n);
            rpc->_prefixCount += n;
            data += n;
            left -= n;
            if (rpc->_prefixCount < 5) continue;
            uint32_t length;
            memcpy(&length, rpc->_prefix + 1, 4);
            rpc->_remaining = ntohl(length);
            if (rpc->_prefix[0] || rpc->_remaining > 12 * 1024 * 1024) return 0;
            rpc->_message = [[NSMutableData alloc] initWithCapacity:rpc->_remaining];
        }
        size_t n = MIN(left, rpc->_remaining);
        [rpc->_message appendBytes:data length:n];
        rpc->_remaining -= n;
        left -= n;
        data += n;
        if (!rpc->_remaining) {
            @autoreleasepool {
                if (!rpc->_receive(rpc->_message)) return 0;
                rpc->_message = nil;
                rpc->_prefixCount = 0;
                rpc->_received = YES;
            }
        }
    }
    return size * count;
}

- (NSInteger)request:(NSString *)method payload:(NSData *)payload receive:(BOOL (^)(NSData *))receive {
    if (!_client || self.cancelled) return -1;
    _prefixCount = 0;
    _received = NO;
    _status = -1;
    _receive = [receive copy];
    _deadline = NSProcessInfo.processInfo.systemUptime + 10;
    NSMutableData *request = [NSMutableData dataWithLength:5];
    uint32_t length = htonl((uint32_t)payload.length);
    memcpy((uint8_t *)request.mutableBytes + 1, &length, 4);
    [request appendData:payload];
    curl_easy_reset(_client);
    curl_easy_setopt(_client, CURLOPT_URL, [_base stringByAppendingString:method].UTF8String);
    curl_easy_setopt(_client, CURLOPT_PROXY, "");
    curl_easy_setopt(_client, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(_client, CURLOPT_HTTP_VERSION, (long)CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE);
    curl_easy_setopt(_client, CURLOPT_HTTPHEADER, _headers);
    curl_easy_setopt(_client, CURLOPT_POSTFIELDSIZE, (long)request.length);
    curl_easy_setopt(_client, CURLOPT_COPYPOSTFIELDS, request.bytes);
    curl_easy_setopt(_client, CURLOPT_CONNECTTIMEOUT_MS, 2000L);
    curl_easy_setopt(_client, CURLOPT_TIMEOUT_MS, [method isEqualToString:@"streamScreenshot"] ? 0L : 3000L);
    curl_easy_setopt(_client, CURLOPT_BUFFERSIZE, 256L * 1024);
    curl_easy_setopt(_client, CURLOPT_HEADERFUNCTION, header);
    curl_easy_setopt(_client, CURLOPT_HEADERDATA, (__bridge void *)self);
    curl_easy_setopt(_client, CURLOPT_WRITEFUNCTION, body);
    curl_easy_setopt(_client, CURLOPT_WRITEDATA, (__bridge void *)self);
    curl_easy_setopt(_client, CURLOPT_NOPROGRESS, 0L);
    curl_easy_setopt(_client, CURLOPT_XFERINFOFUNCTION, progress);
    curl_easy_setopt(_client, CURLOPT_XFERINFODATA, (__bridge void *)self);
    CURLcode result = curl_easy_perform(_client);
    _receive = nil;
    _message = nil;
    if (_status > 0) return _status;
    return result == CURLE_OK && _received && !_prefixCount ? _status : -1;
}
@end
