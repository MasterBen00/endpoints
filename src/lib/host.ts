// One SPA serves mock.baniamin.com, hook.baniamin.com, workers.dev and localhost.
// On the two product hosts "/" is that tool; elsewhere the tools live at /mock and /hook.

export type Tool = 'mock' | 'hook'

const { hostname, protocol, origin } = window.location

/** The tool this hostname is dedicated to, or null (localhost, workers.dev, …). */
export const hostTool: Tool | null = hostname.startsWith('mock.') ? 'mock' : hostname.startsWith('hook.') ? 'hook' : null

/** Origin of the given tool's own host (e.g. https://hook.baniamin.com), or this origin in dev. */
export function toolOrigin(tool: Tool): string {
  if (!hostTool) return origin
  return `${protocol}//${tool}.${hostname.slice(5)}`
}

/** Path prefix for the tool's pages on its own origin: "" on its product host, "/mock" or "/hook" otherwise. */
function prefix(tool: Tool): string {
  return hostTool === tool ? '' : `/${tool}`
}

/** A link to a page of a tool: a router path when it is on this origin, else an absolute URL. */
export function toolHref(tool: Tool, page = ''): { internal: boolean; href: string } {
  const path = `${prefix(tool)}${page}` || '/'
  if (!hostTool || hostTool === tool) return { internal: true, href: path }
  return { internal: false, href: `${toolOrigin(tool)}${page || '/'}` }
}

export const mockBaseUrl = (id: string) => `${toolOrigin('mock')}/x/${id}`
export const hookUrl = (id: string) => `${toolOrigin('hook')}/h/${id}`
export const mockEditUrl = (id: string, token: string) => `${toolOrigin('mock')}${prefix('mock')}/${id}#edit=${token}`
export const hookViewUrl = (id: string, key: string) => `${toolOrigin('hook')}${prefix('hook')}/${id}#key=${key}`
export const mockEditPath = (id: string) => `${prefix('mock')}/${id}`
export const hookViewPath = (id: string) => `${prefix('hook')}/${id}`
