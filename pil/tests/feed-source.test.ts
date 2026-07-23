import { describe, expect, it, vi } from "vitest";
import {
  HttpFeedSource,
  parseFeed,
} from "../src/services/feed-source.js";

describe("RSS and Atom source", () => {
  it("normalizes RSS items and strips markup", () => {
    const items = parseFeed(
      `<?xml version="1.0"?>
       <rss version="2.0">
         <channel>
           <title>Product Updates</title>
           <item>
             <guid isPermaLink="false">release-42</guid>
             <title>Agent API &amp; tools</title>
             <link>/updates/agent-api</link>
             <description><![CDATA[<p>New <strong>tool calling</strong>.</p>]]></description>
             <author>team@example.com</author>
             <pubDate>Wed, 22 Jul 2026 10:00:00 GMT</pubDate>
             <category>AI</category>
           </item>
         </channel>
       </rss>`,
      "https://example.com/feed.xml",
      new Date("2026-07-23T00:00:00Z"),
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      externalId: "release-42",
      sourceUrl: "https://example.com/updates/agent-api",
      title: "Agent API & tools",
      contentText: "New tool calling .",
      author: "team@example.com",
      metadata: {
        format: "rss",
        feedTitle: "Product Updates",
        categories: ["AI"],
      },
    });
    expect(items[0]?.publishedAt?.toISOString()).toBe(
      "2026-07-22T10:00:00.000Z",
    );
    expect(items[0]?.contentHash).toHaveLength(64);
  });

  it("normalizes Atom entries", () => {
    const items = parseFeed(
      `<?xml version="1.0"?>
       <feed xmlns="http://www.w3.org/2005/Atom">
         <title>Engineering</title>
         <entry>
           <id>tag:example.com,2026:7</id>
           <title>Context release</title>
           <link rel="alternate" href="https://example.com/posts/7"/>
           <summary>Context improvements</summary>
           <author><name>Example Team</name></author>
           <updated>2026-07-22T12:00:00Z</updated>
           <category term="agents"/>
         </entry>
       </feed>`,
      "https://example.com/atom.xml",
    );

    expect(items[0]).toMatchObject({
      externalId: "tag:example.com,2026:7",
      sourceUrl: "https://example.com/posts/7",
      title: "Context release",
      contentText: "Context improvements",
      author: "Example Team",
      metadata: {
        format: "atom",
        categories: ["agents"],
      },
    });
  });

  it("rejects feed hosts that resolve to private addresses", async () => {
    const source = new HttpFeedSource({
      resolveAddresses: async () => ["127.0.0.1"],
    });
    await expect(
      source.assertSafeUrl("https://feed.example.com/rss"),
    ).rejects.toThrow("private address");
  });

  it("allows an explicit proxy fake-IP range opt-in", async () => {
    const source = new HttpFeedSource({
      resolveAddresses: async () => ["198.18.3.49"],
      allowProxyFakeIps: true,
    });
    await expect(
      source.assertSafeUrl("https://feed.example.com/rss"),
    ).resolves.toBeUndefined();
  });

  it("uses conditional headers and handles 304", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("if-none-match")).toBe('"feed-v1"');
      expect(headers.get("if-modified-since")).toBe(
        "Wed, 22 Jul 2026 10:00:00 GMT",
      );
      return new Response(null, {
        status: 304,
        headers: { etag: '"feed-v1"' },
      });
    });
    const source = new HttpFeedSource({
      fetchImpl: fetchImpl as typeof fetch,
      resolveAddresses: async () => ["203.0.113.10"],
    });

    await expect(
      source.fetchFeed({
        feedUrl: "https://example.com/feed.xml",
        etag: '"feed-v1"',
        lastModified: "Wed, 22 Jul 2026 10:00:00 GMT",
      }),
    ).resolves.toMatchObject({
      items: [],
      notModified: true,
      etag: '"feed-v1"',
    });
  });
});
