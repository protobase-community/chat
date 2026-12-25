import { createHash, randomBytes } from 'node:crypto'

const json = async <T>(response: Response): Promise<T> => {
  if (!response.ok) throw new Error(`${new URL(response.url).pathname} answered ${response.status}: ${await response.text()}`)
  return response.json() as Promise<T>
}

/** Connect a public OAuth client, with the browser's signed-in session and explicit consent. */
export const connectMcp = async (origin: string, cookie: string) => {
  const { resource, authorization_servers } = await fetch(`${origin}/.well-known/oauth-protected-resource`)
    .then(json<{ resource: string; authorization_servers: [string] }>)
  const { authorization_endpoint, registration_endpoint, token_endpoint } = await fetch(
    `${authorization_servers[0]}/.well-known/oauth-authorization-server`,
  ).then(json<{ authorization_endpoint: string; registration_endpoint: string; token_endpoint: string }>)
  const post = <T>(url: string, body: unknown, headers: HeadersInit = {}) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(json<T>)
  const redirect_uri = 'http://127.0.0.1:49152/callback'
  const { client_id } = await post<{ client_id: string }>(registration_endpoint, {
    client_name: 'Chat MCP integration test',
    redirect_uris: [redirect_uri],
    token_endpoint_auth_method: 'none',
  })
  const code_verifier = randomBytes(32).toString('base64url')
  const state = randomBytes(16).toString('base64url')
  const authorize = new URL(authorization_endpoint)
  authorize.search = new URLSearchParams({
    client_id, redirect_uri, resource, state, scope: 'mcp', response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
  }).toString()
  const browser = { cookie, origin }
  const start = await fetch(authorize, { headers: browser, redirect: 'manual' })
  const connectPage = start.headers.get('location')
  if (!connectPage) throw new Error(`OAuth authorize answered ${start.status}: ${await start.text()}`)
  const { url } = await post<{ url: string }>(`${origin}/api/auth/oauth2/continue`, {
    postLogin: true, oauth_query: new URL(connectPage, origin).search.slice(1),
  }, browser)
  const consent = await post<{ url: string }>(`${origin}/api/auth/oauth2/consent`, {
    accept: true, oauth_query: new URL(url, origin).search.slice(1),
  }, browser)
  const callback = new URL(consent.url)
  const code = callback.searchParams.get('code')
  if (callback.origin + callback.pathname !== redirect_uri || callback.searchParams.get('state') !== state || !code) {
    throw new Error('OAuth consent did not return a code to the registered callback')
  }
  const { access_token } = await fetch(token_endpoint, {
    method: 'POST',
    body: new URLSearchParams({ client_id, redirect_uri, resource, code, code_verifier, grant_type: 'authorization_code' }),
  }).then(json<{ access_token: string }>)
  return mcpClient(resource, access_token)
}

type ToolReply = {
  isError?: boolean
  content?: { type: 'text'; text: string }[]
  resultType?: string
  requestState?: string
  inputRequests?: Record<string, { method: string; params: { message: string } }>
}

/** The stateless MCP HTTP protocol, including the form capabilities needed for write approvals. */
const mcpClient = (url: string, token: string) => {
  const version = '2026-07-28'
  const meta = {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'chat-test', version: '1.0.0' },
    'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } },
  }
  let id = 0
  const request = async <T>(method: string, params: { name?: string; [key: string]: unknown } = {}) => {
    const requestId = ++id
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': version,
        'mcp-method': method,
        ...(params.name && { 'mcp-name': params.name }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params: { ...params, _meta: meta } }),
    })
    const reply = await json<{ id: number; result?: T; error?: unknown }>(response)
    if (reply.id !== requestId || reply.result === undefined) throw new Error(`MCP ${method} failed: ${JSON.stringify(reply.error)}`)
    return reply.result
  }
  const call = (name: string, args: Record<string, unknown>, retry: { requestState?: string; inputResponses?: Record<string, unknown> } = {}) =>
    request<ToolReply>('tools/call', { name, arguments: args, ...retry })
  return { request, call }
}

export const toolText = (reply: ToolReply) => reply.content?.map(({ text }) => text).join('\n') ?? ''

export const toolData = <T>(reply: ToolReply): T => {
  const text = toolText(reply)
  if (reply.isError || reply.resultType === 'input_required') throw new Error(`MCP tool did not complete: ${text || reply.resultType}`)
  return JSON.parse(text) as T
}
