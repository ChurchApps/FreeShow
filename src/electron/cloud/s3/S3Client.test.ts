import { afterEach, describe, expect, it, vi } from "vitest"
import { getErrorMessage, normalizeS3Config, S3Client, S3Error } from "./S3Client"
import { EMPTY_PAYLOAD_HASH, encodePath, sha256Hex, signRequest, uriEncode } from "./sigv4"

const base = { region: "auto", bucket: "freeshow", accessKeyId: "key", secretAccessKey: "secret" }

afterEach(() => {
    vi.unstubAllGlobals()
})

// Example values from https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
describe("sigv4", () => {
    const credentials = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" }
    const date = new Date("2013-05-24T00:00:00Z")

    it("hashes an empty payload", () => {
        expect(sha256Hex("")).toBe(EMPTY_PAYLOAD_HASH)
    })

    it("signs the AWS GET Object example", () => {
        const url = new URL("https://examplebucket.s3.amazonaws.com/test.txt")
        const headers = signRequest({ method: "GET", url, headers: { Range: "bytes=0-9" }, date }, credentials)

        expect(headers.authorization).toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
        expect(headers["x-amz-date"]).toBe("20130524T000000Z")
        expect(headers.host).toBeUndefined()
    })

    it("signs the AWS GET Bucket (List Objects) example with a sorted query string", () => {
        const url = new URL("https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2")
        const headers = signRequest({ method: "GET", url, date }, credentials)

        expect(headers.authorization).toContain("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7")
    })

    it("encodes object keys per segment", () => {
        expect(encodePath("my folder/current (1).zip")).toBe("my%20folder/current%20%281%29.zip")
        expect(uriEncode("a+b=c&d*")).toBe("a%2Bb%3Dc%26d%2A")
    })
})

describe("normalizeS3Config", () => {
    it("adds https, trims slashes and defaults to path style for custom endpoints", () => {
        const config = normalizeS3Config({ ...base, endpoint: "abc.r2.cloudflarestorage.com/", prefix: "/church/main/" })
        expect(config.endpoint).toBe("https://abc.r2.cloudflarestorage.com")
        expect(config.prefix).toBe("church/main")
        expect(config.pathStyle).toBe(true)
    })

    it("defaults to AWS virtual hosted style without an endpoint", () => {
        const config = normalizeS3Config({ ...base, region: "" })
        expect(config.region).toBe("us-east-1")
        expect(config.pathStyle).toBe(false)
    })
})

describe("S3Client URLs", () => {
    it("builds path style URLs", () => {
        const client = new S3Client({ ...base, endpoint: "http://localhost:9000", prefix: "team a" })
        expect(client.getUrl(client.getKey("current.zip")).toString()).toBe("http://localhost:9000/freeshow/team%20a/current.zip")
    })

    it("builds virtual hosted AWS URLs", () => {
        const client = new S3Client({ ...base, region: "eu-west-1" })
        expect(client.getUrl("current.zip").toString()).toBe("https://freeshow.s3.eu-west-1.amazonaws.com/current.zip")
    })
})

describe("S3Client requests", () => {
    it("returns null for a missing object", async () => {
        const fetchMock = vi.fn(async () => new Response(null, { status: 404 }))
        vi.stubGlobal("fetch", fetchMock)

        const client = new S3Client({ ...base, endpoint: "http://localhost:9000" })
        expect(await client.headObject("current.zip")).toBeNull()
        expect(fetchMock).toHaveBeenCalledOnce()
    })

    it("uploads with a signed payload hash and returns the ETag", async () => {
        const fetchMock = vi.fn(async (_url: URL, _init: RequestInit) => new Response(null, { status: 200, headers: { ETag: '"abc123"' } }))
        vi.stubGlobal("fetch", fetchMock)

        const client = new S3Client({ ...base, endpoint: "http://localhost:9000" })
        const etag = await client.putObject("current.zip", Buffer.from("data"), "application/zip")

        expect(etag).toBe("abc123")
        const init = fetchMock.mock.calls[0][1]
        const headers = init.headers as { [key: string]: string }
        expect(init.method).toBe("PUT")
        expect(headers["x-amz-content-sha256"]).toBe("3a6eb0790f39ac87c94f3856b2dd2c5d110e6811602261a9a923d3bb23adc8b7")
        expect(headers.authorization).toContain("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date")
    })

    it("reports S3 error codes when testing the connection", async () => {
        const body = "<Error><Code>InvalidAccessKeyId</Code><Message>The key does not exist.</Message></Error>"
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(body, { status: 403 }))
        )

        const result = await new S3Client({ ...base, endpoint: "http://localhost:9000" }).testConnection()
        expect(result).toEqual({ success: false, error: "Access denied (InvalidAccessKeyId). Check the access key and its permissions." })
    })

    it("escapes server supplied error text, as alerts are rendered as HTML", async () => {
        const client = new S3Client({ ...base, endpoint: "http://localhost:9000" })

        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("", { status: 500, statusText: "<img src=x onerror=alert(1)>" }))
        )
        const fromStatus = await client.testConnection()
        expect(fromStatus).toEqual({ success: false, error: "&lt;img src=x onerror=alert(1)&gt;: GET /freeshow/ failed (500)" })

        const body = `<Error><Code>Bad"Code</Code><Message>x" onmouseover='alert(1)' &lt;b&gt;</Message></Error>`
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(body, { status: 500 }))
        )
        const fromBody = await client.testConnection()
        expect(fromBody).toEqual({ success: false, error: "Bad&quot;Code: x&quot; onmouseover=&#39;alert(1)&#39; &amp;lt;b&amp;gt;" })
    })

    it("gives a readable message for unreachable endpoints", () => {
        const err = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })
        expect(getErrorMessage(err)).toContain("Could not reach the storage server")
        expect(getErrorMessage(new S3Error(500, "InternalError", "Oops"))).toBe("InternalError: Oops")
    })
})
