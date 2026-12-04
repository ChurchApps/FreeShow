import { afterEach, describe, expect, it, vi } from "vitest"
import { getErrorMessage, normalizeS3Config, S3Client, S3Error } from "./S3Client"
import { encodePath, signRequest } from "./sigv4"

const base = { region: "auto", bucket: "freeshow", accessKeyId: "key", secretAccessKey: "secret" }
const mockFetch = (body: BodyInit | null, init: ResponseInit) => {
    const fn = vi.fn(async () => new Response(body, init))
    vi.stubGlobal("fetch", fn)
    return fn
}

afterEach(() => vi.unstubAllGlobals())

describe("S3Client", () => {
    it("signs requests with AWS SigV4", () => {
        const creds = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1" }
        const date = new Date("2013-05-24T00:00:00Z")

        const get = signRequest({ method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), headers: { Range: "bytes=0-9" }, date }, creds)
        expect(get.authorization).toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")

        const list = signRequest({ method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2"), date }, creds)
        expect(list.authorization).toContain("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7")
        expect(encodePath("my folder/current (1).zip")).toBe("my%20folder/current%20%281%29.zip")
    })

    it("normalizes config and builds path-style and AWS URLs", () => {
        const custom = new S3Client({ ...base, endpoint: "abc.r2.cloudflarestorage.com/", bucket: "freeshow/team a/" })
        expect(custom.config).toMatchObject({ endpoint: "https://abc.r2.cloudflarestorage.com", bucket: "freeshow", prefix: "team a", pathStyle: true })
        expect(custom.getUrl(custom.getKey("current.zip")).toString()).toBe("https://abc.r2.cloudflarestorage.com/freeshow/team%20a/current.zip")

        const aws = new S3Client({ ...base, region: "" })
        expect(aws.config).toMatchObject({ region: "us-east-1", pathStyle: false })
        expect(aws.getUrl("current.zip").toString()).toBe("https://freeshow.s3.us-east-1.amazonaws.com/current.zip")
        expect(normalizeS3Config({ ...base, endpoint: "http://localhost:9000" }).pathStyle).toBe(true)
    })

    it("handles headObject 404 and putObject ETag", async () => {
        const client = new S3Client({ ...base, endpoint: "http://localhost:9000" })

        mockFetch(null, { status: 404 })
        expect(await client.headObject("current.zip")).toBeNull()

        mockFetch(null, { status: 200, headers: { ETag: '"abc123"' } })
        expect(await client.putObject("current.zip", Buffer.from("data"), "application/zip")).toBe("abc123")
    })

    it("formats and HTML-escapes error messages", async () => {
        const client = new S3Client({ ...base, endpoint: "http://localhost:9000" })

        mockFetch("<Error><Code>InvalidAccessKeyId</Code><Message>Bad key</Message></Error>", { status: 403 })
        expect(await client.testConnection()).toEqual({ success: false, error: "Access denied (InvalidAccessKeyId). Check the access key and its permissions." })

        mockFetch("", { status: 500, statusText: "<img src=x onerror='alert(1)'>" })
        expect(await client.testConnection()).toEqual({ success: false, error: "&lt;img src=x onerror=&#39;alert(1)&#39;&gt;: GET /freeshow/ failed (500)" })

        expect(getErrorMessage(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toContain("Could not reach the storage server")
        expect(getErrorMessage(new S3Error(500, "InternalError", "Oops"))).toBe("InternalError: Oops")
    })
})
