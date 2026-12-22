// Generated once by scripts/gen-crypto-vectors.mjs from crypto-js. Committed
// literals: do not regenerate to make a failing test pass. Fake keys only.
export const CRYPTO_VECTORS = {
  "masterKeyB64": "Y2FybmV0LWZha2UtdGVzdC1tYXN0ZXIta2V5LTAwMDA=",
  "encKeyHex": "1df0ba24f12941edd02d9580d950f4428482c87d985ab2b2fb63fea69c2e52a8",
  "macKeyHex": "60e4654dc43d213a403e3758c614661bd809c6877ce42a1d824212594c0e804e",
  "envelopes": [
    {
      "name": "empty",
      "plaintext": "",
      "ivHex": "46414b452d544553542d49562d303030",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwMA==:CB9Dl9zeIfiZVYCMDXz4Yg==:7K7VlVlGua9GFPWVy4GAk7ugP6MWaOKH0idtqBMlzfc="
    },
    {
      "name": "1 byte",
      "plaintext": "a",
      "ivHex": "46414b452d544553542d49562d303031",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwMQ==:J9i8OozdKOJnT1lGNh6dPA==:++AHzr4KmNnctOLxSPheuL2N5m+GW5bhjTAuGFNCwbc="
    },
    {
      "name": "15 bytes",
      "plaintext": "abcdefghijklmno",
      "ivHex": "46414b452d544553542d49562d303032",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwMg==:Nqadl+UNIl67/ONEeSLa9Q==:6YHRQxrha8mCNdfMWNqEY3p9IvVprMX8cdqt1Xe/rqg="
    },
    {
      "name": "16 bytes",
      "plaintext": "abcdefghijklmnop",
      "ivHex": "46414b452d544553542d49562d303033",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwMw==:kCzKQjVSPXJlRHWkPFcWnzbZICYKy8YUAu8WLaFB6KM=:WnvQ/AFBnhJPLCEh9zm6fYUd14/le8avSCXIRt7Spd4="
    },
    {
      "name": "17 bytes",
      "plaintext": "abcdefghijklmnopq",
      "ivHex": "46414b452d544553542d49562d303034",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwNA==:9YTqU26jZCTjUsFO+2b3OYo2qN8i1vkBiTJLlUKFp6s=:bISXY3C+iaPIFFxGXONZdP81VW276TMoO0SYXnXt0A8="
    },
    {
      "name": "multi-block",
      "plaintext": "The quick brown fox jumps over the lazy dog. The quick brown fox jumps over the lazy dog. The quick brown fox jumps over the lazy dog. The quick brown fox jumps over the lazy dog. ",
      "ivHex": "46414b452d544553542d49562d303035",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwNQ==:elK1A6OTSC8skIKfnQ9hzRFo+X7OvPdhswDH4xBBTcUKASU8O5Kc4MRLJq/ecnIhyBTNAXd2A4/fe7amcZiRRWiRIO/w2SmlQkbBtnyDvpdzsneeYoRlEb5BR/mplHps2HTwyDsxq7SJZ/ZotOeGhCBBmt2dNWuOOKrpjSGojvtw/1G3kYdqGPmvYgdbLfQNsiYyJKmQP0EigB0GvlUhG0ga6gYol/dtTgWAcYN+sYlV65lwUXKxD1pj0yHaeRqw:JPe0o+UKTZIebV22NNzUXPH7yQ3OHiI/xab9K67sq7k="
    },
    {
      "name": "multi-byte UTF-8",
      "plaintext": "caf\u00e9 \u2014 na\u00efve \u2014 \u65e5\u672c\u8a9e \u2014 \ud83d\udd10\ud83d\ude42",
      "ivHex": "46414b452d544553542d49562d303036",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwNg==:Se9nObx+p3ZeKXRPCpz8KFtzWicEiHJ/3JVO/Zae/QeXMXfnP7C30g+M4ezgOOQV:PLCxP5NumHqCdLqYb5MzyzfxK0+yqCTPLaXLsW4xkmk="
    },
    {
      "name": "leading byte order mark",
      "plaintext": "\ufeffkept as written",
      "ivHex": "46414b452d544553542d49562d303037",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwNw==:A5MRqo0BOryUKdGvGrNMue69Cadh/zqbKjhrPFCqAso=:vjPc1nfSA/PJxf2TGWFHF6ucOwq1EO9Dab9vn+CQwyk="
    },
    {
      "name": "control characters",
      "plaintext": "line1\nline2\ttabbed\r\n\u0000end",
      "ivHex": "46414b452d544553542d49562d303038",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwOA==:vfrKi1xzmmq/6tXKdjvlRUTf4JrKoUCeu7M2Qv4GPQ4=:iBotsj3WjC40qUqFrphE+ZE1eDjgegvRbmoKvrDXNGw="
    },
    {
      "name": "queue-shaped JSON",
      "plaintext": "{\"text\":\"fake idea\",\"tags\":[\"x\"]}",
      "ivHex": "46414b452d544553542d49562d303039",
      "envelope": "carnet-q1:RkFLRS1URVNULUlWLTAwOQ==:SYbN8GkNQR0NJspR+3pV5DdicLXlOWG6SBB/WGBXltgR9fKz9Y162w1rYoTylUSY:7IQ6+z85/RLDb4vqBGT6xDGQgaSJZi4cOL3hA8KDErs="
    }
  ],
  "hostile": {
    "badPadding": "carnet-q1:RkFLRS1URVNULUlWLTkwMA==:dq3DTNHtr5CkhBNI1ouoQg==:M5RJOTg/9C8G8aggchYtN0b8bhgn/nPecuSdo/9J9qY=",
    "truncatedCiphertext": "carnet-q1:RkFLRS1URVNULUlWLTkwMA==:ChxDeWHV561vwSSpBhs6G1jj91x8nMAeKy23I2t1yQ==:c4lwtDhEUn6l906ghhJKR6NSqXjDjmN0zZfdGc6YnfQ=",
    "invalidUtf8": "carnet-q1:RkFLRS1URVNULUlWLTkwMA==:tqF6n7haIUpbCJ4NInqRAA==:SzbWdvbMBlTALqz0gMrpqhxjiRUZx4Q0F63U9NX5D2s=",
    "overLongIvField": "carnet-q1:RkFLRS1URVNULUlWLTkwMA==AAAA:ChxDeWHV561vwSSpBhs6G1jj91x8nMAeKy23I2t1ybs=:ntixOonrJpi+VQJ5oGgC4HNjhu8wcCopIWhrGhcILyY=",
    "wrongTag": "carnet-q2:RkFLRS1URVNULUlWLTkwMA==:ChxDeWHV561vwSSpBhs6G1jj91x8nMAeKy23I2t1ybs=:OxrfkyLM6Dc9LWKFzrWxIVjZMSDuNFc0VCpLfI4ur5Q="
  },
  "sha256": {
    "empty": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "binaryBase64": "AP+ACg3IAQ==",
    "binary": "d475bd8f424e9b80a258c535d1729a57d35b4f9c2f83b28408dd028e92759000",
    "largeLength": 1048577,
    "large": "0d09f3eabb5c78e5d435c41e3b3755f1c4d038657f739d0be0083c24e71235df"
  }
} as const;
