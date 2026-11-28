import { BedrockRuntimeClient, ContentBlock, ConverseCommand, Message } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { AppError } from '../errors';

export type ContentPart =
  | { readonly text: string }
  | { readonly image: { readonly format: 'jpeg' | 'png' | 'webp'; readonly bytes: Uint8Array } }
  | { readonly document: { readonly format: 'pdf'; readonly name: string; readonly bytes: Uint8Array } };

export interface ExtractRequest<T> {
  readonly purpose: string;
  readonly schema: z.ZodType<T>;
  readonly toolName: string;
  readonly toolDescription: string;
  readonly system: string;
  readonly content: readonly ContentPart[];
  readonly maxTokens: number;
  readonly vision?: boolean;
  /** Deterministic checks on the parsed value; returned problems trigger a retry with feedback. */
  readonly verify?: (value: T) => string[];
}

export interface Usage { readonly inputTokens: number; readonly outputTokens: number }
export interface ExtractResult<T> { readonly value: T; readonly usage: Usage }

/** Interpretation port: produces schema-validated structured data only. */
export interface StructuredLlm {
  extract<T>(req: ExtractRequest<T>): Promise<ExtractResult<T>>;
}

/** One initial attempt plus one retry carrying the validation problems back to the model. */
export const MAX_LLM_ATTEMPTS = 2;

/**
 * Bedrock Converse with a single forced tool; the tool input is the structured output.
 * https://docs.aws.amazon.com/bedrock/latest/userguide/tool-use-inference-call.html
 */
export class BedrockStructuredLlm implements StructuredLlm {
  constructor(
    private readonly client: BedrockRuntimeClient,
    private readonly modelId: string,
    private readonly visionModelId: string,
  ) {}

  async extract<T>(req: ExtractRequest<T>): Promise<ExtractResult<T>> {
    const jsonSchema = z.toJSONSchema(req.schema, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;
    delete jsonSchema.$schema;
    const messages: Message[] = [{ role: 'user', content: req.content.map(toBlock) }];
    let usage = { inputTokens: 0, outputTokens: 0 };
    let lastProblems: string[] = [];

    for (let attempt = 1; attempt <= MAX_LLM_ATTEMPTS; attempt++) {
      let res;
      try {
        res = await this.client.send(new ConverseCommand({
          modelId: req.vision ? this.visionModelId : this.modelId,
          system: [{ text: req.system }],
          messages,
          toolConfig: {
            tools: [{ toolSpec: { name: req.toolName, description: req.toolDescription, inputSchema: { json: jsonSchema as never } } }],
            toolChoice: { tool: { name: req.toolName } },
          },
          inferenceConfig: { maxTokens: req.maxTokens, temperature: 0 },
        }));
      } catch (e) {
        throw new AppError('EXTERNAL_API', `AI model call failed: ${(e as Error).message}`, 'Try again in a minute', { purpose: req.purpose });
      }
      usage = { inputTokens: usage.inputTokens + (res.usage?.inputTokens ?? 0), outputTokens: usage.outputTokens + (res.usage?.outputTokens ?? 0) };
      const content = res.output?.message?.content ?? [];
      const toolUse = content.find((c) => c.toolUse)?.toolUse;
      const parsed = req.schema.safeParse(toolUse?.input);
      lastProblems = parsed.success
        ? (req.verify?.(parsed.data) ?? [])
        : parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
      if (parsed.success && !lastProblems.length) return { value: parsed.data, usage };
      if (toolUse && attempt < MAX_LLM_ATTEMPTS) {
        messages.push({ role: 'assistant', content });
        messages.push({
          role: 'user',
          content: [{
            toolResult: {
              toolUseId: toolUse.toolUseId!,
              status: 'error',
              content: [{ text: `Rejected. Fix these problems and call ${req.toolName} again. Do not invent values; use null where unknown.\n- ${lastProblems.join('\n- ')}` }],
            },
          }],
        });
      }
    }
    throw new AppError('LLM_INVALID_OUTPUT', `AI output for ${req.purpose} failed validation`, 'Rephrase or add detail, then try again', { problems: lastProblems });
  }
}

function toBlock(p: ContentPart): ContentBlock {
  if ('text' in p) return { text: p.text };
  if ('image' in p) return { image: { format: p.image.format, source: { bytes: p.image.bytes } } };
  return { document: { format: p.document.format, name: p.document.name, source: { bytes: p.document.bytes } } };
}
