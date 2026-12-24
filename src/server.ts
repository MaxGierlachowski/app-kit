/** The Node side: signs identities for Chatwoot and reads its webhook, rate limits (./security.ts) and push (./push.ts). */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createChatwoot, inboxUrl } from './chatwoot.ts'

export * from './chatwoot.ts'
export * from './push.ts'
export * from './security.ts'

export type SupportConfig = {
  /** Chatwoot's address, for example https://support.example */
  url?: string
  /** Identifier of the API inbox. */
  inbox?: string
  /** HMAC token of the API inbox (identity validation). */
  hmacToken?: string
  fetch?: typeof fetch
}

export const supportConfigFromEnv = (env: Record<string, string | undefined> = process.env): SupportConfig => ({
  url: env.CHATWOOT_URL,
  inbox: env.CHATWOOT_INBOX_IDENTIFIER,
  hmacToken: env.CHATWOOT_HMAC_TOKEN,
})

/** Null when Chatwoot is not configured: the routes then answer 503 and the app hides the chat. */
export function createSupport({ url, inbox, hmacToken, fetch }: SupportConfig) {
  if (!url || !inbox || !hmacToken) return null
  const sign = (value: string) => createHmac('sha256', hmacToken).update(value).digest('hex')
  return { ...createChatwoot({ url: inboxUrl(url, inbox), sign, fetch }), sign }
}
export type Support = NonNullable<ReturnType<typeof createSupport>>

/** Compares a secret from a request without telling by the time how much of it was right. Never true for an empty one. */
export function secretMatches(given: string | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false
  const [a, b] = [Buffer.from(given), Buffer.from(expected)]
  return a.length === b.length && timingSafeEqual(a, b)
}

type Webhook = {
  event?: string
  message_type?: string
  private?: boolean
  content?: string | null
  sender?: { name?: string | null; available_name?: string | null } | null
  conversation?: {
    custom_attributes?: Record<string, unknown> | null
    contact_inbox?: { source_id?: string } | null
    meta?: { sender?: { identifier?: string | null; email?: string | null } | null } | null
  } | null
}
export type SupportReply = {
  text: string
  author: string | null
  /** The contact: whichever Chatwoot sent along. */
  identifier?: string
  sourceId?: string
  email?: string
  /** Attributes of the conversation. */
  attributes: Record<string, unknown>
}

/** The team's public answer in a webhook of Chatwoot, null for every other event (own messages, internal notes, …). */
export function readReply(body: unknown): SupportReply | null {
  const event = body as Webhook | null
  if (!event || typeof event !== 'object') return null
  if (event.event !== 'message_created' || event.message_type !== 'outgoing' || event.private || !event.content) return null
  const contact = event.conversation?.meta?.sender
  return {
    text: event.content,
    author: event.sender?.available_name || event.sender?.name || null,
    identifier: contact?.identifier ?? undefined,
    sourceId: event.conversation?.contact_inbox?.source_id,
    email: contact?.email ?? undefined,
    attributes: event.conversation?.custom_attributes ?? {},
  }
}

/** Fits an answer into a push notification. */
export const preview = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
