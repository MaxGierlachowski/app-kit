/**
 * The client API of a Chatwoot API inbox, for a server in between (see ./server) or straight from an app. Used straight
 * from an app there is no secret: a contact's random source id is the key to its messages.
 */
export type ChatMessage = {
  id: number
  text: string
  fromTeam: boolean
  /** Name of the team member, null for own messages. */
  author: string | null
  /** Milliseconds. */
  at: number
}

type RawMessage = {
  id: number
  content: string | null
  /** 0 is from the person, 1 from the team; anything else is an event of the conversation. */
  message_type: number
  /** Seconds. */
  created_at: number
  private?: boolean
  sender?: { name?: string | null; available_name?: string | null } | null
}
type Conversation = { id: number; status: string; messages?: RawMessage[] }

export type NewContact = {
  /** The person's stable id. Needs a signature, so only servers set it. */
  identifier?: string
  /** Fixes the key of the contact. Chatwoot shows a conversation to anyone who knows it, so it must not be guessable. */
  sourceId?: string
  name: string
  /**
   * Only an address that was VERIFIED. Chatwoot joins contacts by this field, so an address someone just typed in could
   * open another person's conversation. Put such an address into `attributes`.
   */
  verifiedEmail?: string
  attributes?: Record<string, string | undefined>
}

export type ChatwootOptions = {
  /** https://support.example/public/api/v1/inboxes/<inbox identifier>, see inboxUrl. */
  url: string
  /** HMAC of an identifier with the inbox token, servers only. */
  sign?: (identifier: string) => string
  fetch?: typeof fetch
  timeoutMs?: number
}

const INCOMING = 0
const OUTGOING = 1

/** Chatwoot refused, or could not be reached (status 0). */
export class ChatwootError extends Error {
  readonly status: number
  constructor(status: number) {
    super(status ? `Chatwoot answered ${status}` : 'Chatwoot is not reachable')
    this.name = 'ChatwootError'
    this.status = status
  }
}
/** Chatwoot does not know this contact (yet, or its data was deleted there). */
export class UnknownContact extends ChatwootError {
  constructor() {
    super(404)
    this.name = 'UnknownContact'
  }
}

export const inboxUrl = (server: string, inbox: string) => `${server.replace(/\/+$/, '')}/public/api/v1/inboxes/${inbox}`

export function createChatwoot({ url, sign, fetch: fetchFn = (...args) => fetch(...args), timeoutMs = 10_000 }: ChatwootOptions) {
  async function call<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    try {
      const res = await fetchFn(`${url}/contacts${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: abort.signal,
      })
      if (res.status === 404) throw new UnknownContact()
      if (!res.ok) throw new ChatwootError(res.status)
      return (await res.json()) as T
    } catch (error) {
      throw error instanceof ChatwootError ? error : new ChatwootError(0)
    } finally {
      clearTimeout(timer)
    }
  }

  const conversationsOf = (contact: string) => call<Conversation[]>(`/${encodeURIComponent(contact)}/conversations`)

  /** Creates the contact (or finds it by its identifier) and answers its source id. */
  async function createContact({ identifier, sourceId, name, verifiedEmail, attributes }: NewContact): Promise<string> {
    const { source_id } = await call<{ source_id: string }>('', {
      source_id: sourceId,
      identifier,
      identifier_hash: identifier && sign ? sign(identifier) : undefined,
      name,
      email: verifiedEmail,
      custom_attributes: attributes,
    })
    return source_id
  }

  /** Adds attributes the team sees next to the conversation. */
  async function setAttributes(contact: string, attributes: Record<string, string>, identifier?: string) {
    await call(
      `/${encodeURIComponent(contact)}`,
      { identifier, identifier_hash: identifier && sign ? sign(identifier) : undefined, custom_attributes: attributes },
      'PATCH',
    )
  }

  /** Every message with the team over all conversations, oldest first. Internal notes never appear. */
  async function messages(contact: string): Promise<ChatMessage[]> {
    const conversations = await conversationsOf(contact)
    // The list carries every message. The endpoint of one conversation, for servers without them, stops after 20.
    const lists = await Promise.all(
      conversations.map((c) => c.messages ?? call<RawMessage[]>(`/${encodeURIComponent(contact)}/conversations/${c.id}/messages`)),
    )
    return lists
      .flat()
      .filter((m) => !m.private && m.content && (m.message_type === INCOMING || m.message_type === OUTGOING))
      .map((m) => {
        const fromTeam = m.message_type === OUTGOING
        return { id: m.id, text: m.content!, fromTeam, author: fromTeam ? m.sender?.available_name || m.sender?.name || null : null, at: m.created_at * 1000 }
      })
      .sort((a, b) => a.id - b.id)
  }

  /** Writes into the open conversation, or starts a new one after the team closed the last. */
  async function send(contact: string, text: string, newConversation: { attributes?: Record<string, string> } = {}) {
    const open = (await conversationsOf(contact)).filter((c) => c.status !== 'resolved').sort((a, b) => b.id - a.id)[0]
    const path = `/${encodeURIComponent(contact)}/conversations`
    const { id } = open ?? (await call<Conversation>(path, newConversation.attributes ? { custom_attributes: newConversation.attributes } : {}))
    await call(`${path}/${id}/messages`, { content: text })
  }

  return { createContact, setAttributes, messages, send }
}
export type Chatwoot = ReturnType<typeof createChatwoot>

/** The newest answer of the team, 0 without one. */
export const lastReplyId = (messages: { id: number; fromTeam: boolean }[]) =>
  messages.reduce((last, m) => (m.fromTeam && m.id > last ? m.id : last), 0)
