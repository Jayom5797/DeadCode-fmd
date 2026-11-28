import { z } from 'zod';
import { fetchJson } from './http';
import { SecretSource } from './secrets';
import { SearchResult } from '../interpretation/extractors';

export interface WebSearch { search(query: string, maxResults: number): Promise<SearchResult[]> }

const TavilyResponse = z.object({
  results: z.array(z.object({ url: z.string(), title: z.string(), content: z.string() })),
});

/** Tavily Search API. https://docs.tavily.com/documentation/api-reference/endpoint/search */
export class TavilySearch implements WebSearch {
  constructor(private readonly apiKey: SecretSource, private readonly fetchImpl: typeof fetch = fetch) {}

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const key = await this.apiKey();
    const r = await fetchJson('Tavily', 'https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: maxResults, search_depth: 'advanced', include_answer: false }),
    }, TavilyResponse, this.fetchImpl);
    return r.results.filter((x) => /^https:\/\//.test(x.url)).map((x) => ({ url: x.url, title: x.title, content: x.content }));
  }
}
