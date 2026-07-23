import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { XMLParser } from "fast-xml-parser";
import { UpstreamError, ValidationError } from "../domain/errors.js";
import type { UpsertSourceItemInput } from "../domain/types.js";

const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS_PER_SYNC = 100;
const MAX_ITEM_TEXT_LENGTH = 100_000;
const MAX_REDIRECTS = 3;

type FetchLike = typeof fetch;
type AddressResolver = (hostname: string) => Promise<string[]>;

export interface FetchFeedInput {
  feedUrl: string;
  etag: string | null;
  lastModified: string | null;
}

export interface FetchFeedResult {
  items: UpsertSourceItemInput[];
  etag: string | null;
  lastModified: string | null;
  notModified: boolean;
}

export interface FeedSource {
  assertSafeUrl(rawUrl: string): Promise<void>;
  fetchFeed(input: FetchFeedInput): Promise<FetchFeedResult>;
}

interface FeedSourceOptions {
  fetchImpl?: FetchLike;
  resolveAddresses?: AddressResolver;
  timeoutMs?: number;
  allowProxyFakeIps?: boolean;
}

type XmlValue =
  | string
  | number
  | boolean
  | null
  | XmlValue[]
  | { [key: string]: XmlValue };

function isRecord(
  value: XmlValue | undefined,
): value is Record<string, XmlValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: XmlValue | undefined): XmlValue[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function scalar(value: XmlValue | undefined): string | null {
  if (typeof value === "string" || typeof value === "number") {
    const result = String(value).trim();
    return result.length > 0 ? result : null;
  }
  if (Array.isArray(value)) return scalar(value[0]);
  if (isRecord(value)) {
    return scalar(value["#text"] ?? value["@_href"] ?? value["@_url"]);
  }
  return null;
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    apos: "'",
    gt: ">",
    lt: "<",
    nbsp: " ",
    quot: '"',
  };
  return value.replace(
    /&(#x?[0-9a-f]+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity.startsWith("#")) {
        const hexadecimal = entity[1]?.toLowerCase() === "x";
        const parsed = Number.parseInt(
          entity.slice(hexadecimal ? 2 : 1),
          hexadecimal ? 16 : 10,
        );
        return Number.isFinite(parsed) ? String.fromCodePoint(parsed) : match;
      }
      return named[entity.toLowerCase()] ?? match;
    },
  );
}

function toPlainText(value: string | null): string {
  if (!value) return "";
  return decodeEntities(
    value
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_ITEM_TEXT_LENGTH);
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function absoluteUrl(value: string | null, feedUrl: string): string {
  if (!value) return feedUrl;
  try {
    return new URL(value, feedUrl).toString();
  } catch {
    return feedUrl;
  }
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function atomLink(value: XmlValue | undefined): string | null {
  for (const candidate of asArray(value)) {
    if (typeof candidate === "string") return candidate;
    if (!isRecord(candidate)) continue;
    const relation = scalar(candidate["@_rel"]);
    const href = scalar(candidate["@_href"]);
    if (href && (!relation || relation === "alternate")) return href;
  }
  return null;
}

function categoryValues(value: XmlValue | undefined): string[] {
  return asArray(value)
    .map((candidate) => {
      if (isRecord(candidate)) {
        return scalar(candidate["@_term"] ?? candidate["#text"]);
      }
      return scalar(candidate);
    })
    .filter((candidate): candidate is string => candidate !== null);
}

function normalizeItem(input: {
  item: XmlValue;
  format: "rss" | "atom";
  feedUrl: string;
  feedTitle: string | null;
  fetchedAt: Date;
}): UpsertSourceItemInput | null {
  if (!isRecord(input.item)) return null;
  const item = input.item;
  const isAtom = input.format === "atom";
  const sourceUrl = absoluteUrl(
    isAtom ? atomLink(item.link) : scalar(item.link),
    input.feedUrl,
  );
  const rawContent = scalar(
    isAtom
      ? item.content ?? item.summary
      : item["content:encoded"] ?? item.description,
  );
  const contentText = toPlainText(rawContent);
  const title =
    toPlainText(scalar(item.title)) ||
    contentText.slice(0, 160) ||
    "(untitled)";
  const publishedAt = parseDate(
    scalar(
      isAtom
        ? item.published ?? item.updated
        : item.pubDate ?? item["dc:date"] ?? item.date,
    ),
  );
  const authorValue = isAtom ? item.author : item.author ?? item["dc:creator"];
  const author = isRecord(authorValue)
    ? scalar(authorValue.name)
    : scalar(authorValue);
  const explicitId = scalar(isAtom ? item.id : item.guid);
  const externalId =
    explicitId ??
    (sourceUrl !== input.feedUrl ? sourceUrl : null) ??
    hash(`${title}\n${publishedAt?.toISOString() ?? ""}\n${contentText}`);
  const contentHash = hash(
    `${title}\n${sourceUrl}\n${publishedAt?.toISOString() ?? ""}\n${contentText}`,
  );

  return {
    externalId,
    sourceUrl,
    title,
    contentText,
    author,
    publishedAt,
    fetchedAt: input.fetchedAt,
    contentHash,
    metadata: {
      format: input.format,
      feedTitle: input.feedTitle,
      categories: categoryValues(item.category),
    },
  };
}

export function parseFeed(
  xml: string,
  feedUrl: string,
  fetchedAt = new Date(),
): UpsertSourceItemInput[] {
  let parsed: XmlValue;
  try {
    parsed = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      textNodeName: "#text",
      trimValues: true,
    }).parse(xml) as XmlValue;
  } catch (error) {
    throw new UpstreamError(
      `Feed XML could not be parsed: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }

  if (!isRecord(parsed)) {
    throw new UpstreamError("Feed XML has no document root");
  }

  let format: "rss" | "atom";
  let container: Record<string, XmlValue>;
  let rawItems: XmlValue[];

  const rssRoot = parsed.rss;
  const atomRoot = parsed.feed;
  if (isRecord(rssRoot) && isRecord(rssRoot.channel)) {
    format = "rss";
    container = rssRoot.channel;
    rawItems = asArray(container.item);
  } else if (isRecord(atomRoot)) {
    format = "atom";
    container = atomRoot;
    rawItems = asArray(container.entry);
  } else {
    throw new UpstreamError("Document is neither an RSS nor an Atom feed");
  }

  const feedTitle = scalar(container.title);
  return rawItems
    .slice(0, MAX_ITEMS_PER_SYNC)
    .map((item) =>
      normalizeItem({ item, format, feedUrl, feedTitle, fetchedAt }),
    )
    .filter((item): item is UpsertSourceItemInput => item !== null);
}

function isPrivateAddress(
  address: string,
  allowProxyFakeIps: boolean,
): boolean {
  const normalized = address.toLowerCase().split("%")[0] ?? address;
  const version = isIP(normalized);
  if (version === 4) {
    const parts = normalized.split(".").map(Number);
    const first = parts[0] ?? -1;
    const second = parts[1] ?? -1;
    return (
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (!allowProxyFakeIps &&
        first === 198 &&
        (second === 18 || second === 19)) ||
      first >= 224
    );
  }
  if (version === 6) {
    if (normalized.startsWith("::ffff:")) {
      return isPrivateAddress(normalized.slice(7), allowProxyFakeIps);
    }
    return (
      normalized === "::" ||
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized)
    );
  }
  return true;
}

async function defaultResolveAddresses(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true, verbatim: true })).map(
    (result) => result.address,
  );
}

async function readLimitedBody(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new UpstreamError("Feed response exceeds the 2 MB limit");
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new UpstreamError("Feed response exceeds the 2 MB limit");
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export class HttpFeedSource implements FeedSource {
  private readonly fetchImpl: FetchLike;
  private readonly resolveAddresses: AddressResolver;
  private readonly timeoutMs: number;
  private readonly allowProxyFakeIps: boolean;

  constructor(options: FeedSourceOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.resolveAddresses = options.resolveAddresses ?? defaultResolveAddresses;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.allowProxyFakeIps = options.allowProxyFakeIps ?? false;
  }

  async assertSafeUrl(rawUrl: string): Promise<void> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new ValidationError("feedUrl must be a valid URL");
    }
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new ValidationError("feedUrl must use http or https");
    }
    if (url.username || url.password) {
      throw new ValidationError("feedUrl must not contain credentials");
    }
    if (url.hostname.toLowerCase() === "localhost") {
      throw new ValidationError("feedUrl cannot target a private host");
    }

    let addresses: string[];
    try {
      addresses = await this.resolveAddresses(url.hostname);
    } catch {
      throw new ValidationError("feedUrl hostname could not be resolved");
    }
    if (
      addresses.length === 0 ||
      addresses.some((address) =>
        isPrivateAddress(address, this.allowProxyFakeIps),
      )
    ) {
      throw new ValidationError("feedUrl cannot target a private address");
    }
  }

  async fetchFeed(input: FetchFeedInput): Promise<FetchFeedResult> {
    let currentUrl = input.feedUrl;
    for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
      await this.assertSafeUrl(currentUrl);
      const headers = new Headers({
        accept:
          "application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9",
        "user-agent": "Conti-PIL/0.1 (+https://github.com/lucaszzz1202/Conti)",
      });
      if (input.etag) headers.set("if-none-match", input.etag);
      if (input.lastModified) {
        headers.set("if-modified-since", input.lastModified);
      }

      let response: Response;
      try {
        response = await this.fetchImpl(currentUrl, {
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        throw new UpstreamError(
          `Feed request failed: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      }

      const etag = response.headers.get("etag") ?? input.etag;
      const lastModified =
        response.headers.get("last-modified") ?? input.lastModified;
      if (response.status === 304) {
        return { items: [], etag, lastModified, notModified: true };
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location || redirectCount === MAX_REDIRECTS) {
          throw new UpstreamError("Feed redirected too many times");
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new UpstreamError(
          `Feed request returned HTTP ${response.status}`,
        );
      }

      const xml = await readLimitedBody(response, MAX_FEED_BYTES);
      return {
        items: parseFeed(xml, currentUrl),
        etag,
        lastModified,
        notModified: false,
      };
    }
    throw new UpstreamError("Feed redirected too many times");
  }
}
