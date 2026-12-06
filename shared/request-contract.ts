import type { RequestContract, RequestParameter, JsonRule, JsonType } from './types'

type Obj = Record<string, unknown>
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const jsonTypes = ['null', 'boolean', 'object', 'array', 'number', 'integer', 'string'] as const
const isJsonType = (type: unknown): type is JsonType => jsonTypes.some(item => item === type)
const fieldName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200
const isLocation = (value: unknown): value is RequestParameter['in'] => ['path', 'query', 'header', 'cookie'].some(item => item === value)
const mediaName = (value: string) => value.split(';')[0]!.trim().toLowerCase()
const isJsonMedia = (value: string) => value === 'application/json' || value.endsWith('+json')
const resolveSelf = (value: unknown) => value
type Resolve = (value: unknown) => unknown

/** Keep the request-side subset we validate, without storing the whole imported spec. */
function jsonRule(value: unknown, resolve: Resolve, budget: { nodes: number }, depth = 0): JsonRule | undefined {
  if (depth >= 12 || budget.nodes <= 0) return
  const schema = resolve(value)
  if (!isObj(schema) || schema.readOnly === true) return
  budget.nodes--
  const types = (Array.isArray(schema.type) ? schema.type : [schema.type]).filter(isJsonType)
  if (schema.nullable === true && types.length && !types.includes('null')) types.push('null')
  const props = isObj(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required)
    ? [...new Set(schema.required.filter(fieldName).filter(name => {
      const prop = resolve(Object.hasOwn(props, name) ? props[name] : undefined)
      return !isObj(prop) || prop.readOnly !== true
    }))].slice(0, 100)
    : []
  const properties = Object.entries(props).flatMap(([name, property]) => {
    if (!fieldName(name)) return []
    const child = jsonRule(property, resolve, budget, depth + 1)
    return child ? [[name, child] as const] : []
  })
  const items = jsonRule(schema.items, resolve, budget, depth + 1)
  const allOf = Array.isArray(schema.allOf)
    ? schema.allOf.flatMap(part => jsonRule(part, resolve, budget, depth + 1) ?? [])
    : []
  if (!(types.length || required.length || properties.length || items || allOf.length)) return
  return {
    ...(types.length ? { type: [...new Set(types)] } : {}),
    ...(required.length ? { required } : {}),
    ...(properties.length ? { properties: Object.fromEntries(properties) } : {}),
    ...(items ? { items } : {}),
    ...(allOf.length ? { allOf } : {}),
  }
}

/** Also used for API input so stored contracts follow the same limits and shape. */
export function normalizeRequestContract(value: unknown, resolve = resolveSelf): RequestContract | undefined {
  if (!isObj(value)) return
  const parameters: RequestParameter[] = Array.isArray(value.parameters)
    ? value.parameters.flatMap(p => isObj(p) && isLocation(p.in) && fieldName(p.name) &&
      (p.in !== 'header' || /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(p.name)) ? [{ in: p.in, name: p.name }] : []).slice(0, 100)
    : []
  const budget = { nodes: 160 }
  const body = isObj(value.body) && isObj(value.body.content) ? value.body : undefined
  const content = Object.entries(body?.content ?? {}).flatMap(([type, schema]) => {
    const media = mediaName(type)
    if (!/^[a-z0-9!#$&^_.+*-]+\/[a-z0-9!#$&^_.+*-]+$/.test(media) || media.length > 200) return []
    const rule = isJsonMedia(media) ? jsonRule(schema, resolve, budget) ?? {} : null
    return [[media, rule] as const]
  }).slice(0, 20)
  if (!parameters.length && !content.length) return
  return { parameters, ...(body && content.length ? { body: { required: body.required === true, content: Object.fromEntries(content) } } : {}) }
}

export function importRequestContract(item: Obj, operation: Obj, swagger: Obj | null, resolve: Resolve): RequestContract | undefined {
  const parameters = new Map<string, Obj>()
  for (const list of [item.parameters, operation.parameters]) {
    if (!Array.isArray(list)) continue
    for (const parameter of list) {
      const p = resolve(parameter)
      if (!isObj(p) || !fieldName(p.name) || typeof p.in !== 'string') continue
      parameters.set(p.in + ':' + (p.in === 'header' ? p.name.toLowerCase() : p.name), p)
    }
  }
  const allParameters = [...parameters.values()]
  let body: unknown
  if (swagger) {
    const parameter = allParameters.find(p => p.in === 'body')
    const consumes = Array.isArray(operation.consumes) ? operation.consumes : swagger.consumes
    if (parameter) body = {
      required: parameter.required,
      content: Object.fromEntries((Array.isArray(consumes) && consumes.length ? consumes.filter(fieldName) : ['application/json'])
        .map(type => [type, parameter.schema])),
    }
  } else {
    const requestBody = resolve(operation.requestBody)
    if (isObj(requestBody) && isObj(requestBody.content)) body = {
      required: requestBody.required,
      content: Object.fromEntries(Object.entries(requestBody.content).map(([type, media]) => [type, isObj(media) ? media.schema : undefined])),
    }
  }
  return normalizeRequestContract({ parameters: allParameters.filter(p => p.required === true || p.in === 'path'), body }, resolve)
}

function isType(value: unknown, type: JsonType): boolean {
  switch (type) {
    case 'null': return value === null
    case 'object': return isObj(value)
    case 'array': return Array.isArray(value)
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    default: return typeof value === type
  }
}

function mediaMatches(actual: string, pattern: string) {
  return actual === pattern || pattern === '*/*' || (pattern.endsWith('/*') && actual.startsWith(pattern.slice(0, -1)))
}

const MAX_ISSUES = 20

export function inspectRequestContract(contract: RequestContract, req: {
  headers: Headers; query: URLSearchParams; bodyText: string; bodyTruncated?: boolean
}, params: Record<string, string>): { issues: string[]; tooLarge?: boolean } {
  const issues: string[] = []
  const add = (message: string) => { if (issues.length < MAX_ISSUES) issues.push(message) }
  const cookies = (req.headers.get('cookie') ?? '').split(';').map(part => part.trim().split('=')[0])
  for (const parameter of contract.parameters) {
    const { name, in: location } = parameter
    const present = location === 'path' ? Object.hasOwn(params, name)
      : location === 'query' ? req.query.has(name) : location === 'header' ? req.headers.has(name) : cookies.includes(name)
    if (!present) add('Missing required ' + location + ': ' + name)
  }

  const body = contract.body
  if (!body) return { issues }
  if (!req.bodyText && !req.bodyTruncated) {
    if (body.required) add('Missing required request body')
    return { issues }
  }
  const actual = mediaName(req.headers.get('content-type') ?? '')
  const patterns = Object.keys(body.content)
  const match = actual && (patterns.find(type => type === actual) ?? patterns.find(type => type !== '*/*' && mediaMatches(actual, type))
    ?? patterns.find(type => type === '*/*'))
  if (!match) {
    add(actual ? 'Request Content-Type is not listed in the imported contract' : 'Request body needs a Content-Type')
    return { issues }
  }
  if (body.content[match] === null && !isJsonMedia(actual)) return { issues }
  if (req.bodyTruncated) {
    add('JSON body exceeds the validation size limit')
    return { issues, tooLarge: true }
  }
  let value: unknown
  try { value = JSON.parse(req.bodyText) } catch {
    add('Body is not valid JSON')
    return { issues }
  }

  const keyPath = (parent: string, key: string) => /^[A-Za-z_$][\w$]*$/.test(key) ? parent + '.' + key : parent + '[' + JSON.stringify(key) + ']'
  let checked = 0
  function check(rule: JsonRule, actualValue: unknown, path: string) {
    if (issues.length >= MAX_ISSUES) return
    if (++checked > 10_000) {
      if (checked === 10_001) add('JSON body exceeds the validation complexity limit')
      return
    }
    if (rule.type?.length && !rule.type.some(type => isType(actualValue, type))) {
      add('Expected ' + rule.type.join(' or ') + ' at ' + path)
      return
    }
    if (isObj(actualValue)) {
      for (const key of rule.required ?? []) if (!Object.hasOwn(actualValue, key)) add('Missing required field: ' + keyPath(path, key))
      for (const [key, property] of Object.entries(rule.properties ?? {})) {
        if (Object.hasOwn(actualValue, key)) check(property, actualValue[key], keyPath(path, key))
      }
    }
    if (Array.isArray(actualValue) && rule.items) {
      for (let index = 0; index < actualValue.length && issues.length < MAX_ISSUES && checked <= 10_000; index++) {
        check(rule.items, actualValue[index], path + '[' + index + ']')
      }
    }
    for (const part of rule.allOf ?? []) check(part, actualValue, path)
  }
  check(body.content[match] ?? {}, value, '$')
  return { issues }
}
