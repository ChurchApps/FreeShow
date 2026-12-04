// AWS Signature Version 4 request signing for S3 compatible storage.
// https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html

import crypto from "crypto"

export const EMPTY_PAYLOAD_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

export interface SigningCredentials {
    accessKeyId: string
    secretAccessKey: string
    region: string
}

export interface SignRequestInput {
    method: string
    url: URL
    headers?: { [key: string]: string }
    payloadHash?: string
    date?: Date
    service?: string
}

export function sha256Hex(data: string | Buffer | Uint8Array) {
    return crypto.createHash("sha256").update(data).digest("hex")
}

function hmac(key: string | Buffer, data: string) {
    return crypto.createHmac("sha256", key).update(data, "utf8").digest()
}

// RFC 3986 encoding as required by SigV4
export function uriEncode(value: string) {
    return encodeURIComponent(value).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())
}

export function encodePath(path: string) {
    return path.split("/").map(uriEncode).join("/")
}

function getCanonicalQuery(url: URL) {
    const params = [...url.searchParams.entries()].map(([k, v]) => [uriEncode(k), uriEncode(v)])
    params.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])))
    return params.map(([k, v]) => `${k}=${v}`).join("&")
}

export function signRequest(input: SignRequestInput, credentials: SigningCredentials): { [key: string]: string } {
    const service = input.service || "s3"
    const payloadHash = input.payloadHash || EMPTY_PAYLOAD_HASH
    const amzDate = (input.date || new Date()).toISOString().replace(/[:-]|\.\d{3}/g, "")
    const dateStamp = amzDate.slice(0, 8)

    const headers: { [key: string]: string } = {}
    Object.entries(input.headers || {}).forEach(([key, value]) => {
        headers[key.toLowerCase()] = String(value).trim().replace(/\s+/g, " ")
    })
    headers.host = input.url.host
    headers["x-amz-date"] = amzDate
    headers["x-amz-content-sha256"] = payloadHash

    const sortedKeys = Object.keys(headers).sort()
    const canonicalHeaders = sortedKeys.map((key) => `${key}:${headers[key]}\n`).join("")
    const signedHeaders = sortedKeys.join(";")

    const canonicalRequest = [input.method.toUpperCase(), input.url.pathname || "/", getCanonicalQuery(input.url), canonicalHeaders, signedHeaders, payloadHash].join("\n")
    const scope = `${dateStamp}/${credentials.region}/${service}/aws4_request`
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n")

    const dateKey = hmac("AWS4" + credentials.secretAccessKey, dateStamp)
    const regionKey = hmac(dateKey, credentials.region)
    const serviceKey = hmac(regionKey, service)
    const signingKey = hmac(serviceKey, "aws4_request")
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex")

    const authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    // host is set by fetch from the URL
    delete headers.host
    return { ...headers, authorization }
}
