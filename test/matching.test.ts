import { describe, expect, it } from 'vitest'
import { newEndpoint } from '../shared/defaults'
import { findEndpoint, matchPath, normalizePath, pathExists } from '../shared/matching'

describe('matchPath', () => {
  it('matches static paths case-insensitively, ignoring trailing slashes', () => {
    expect(matchPath('/users', '/users')).toEqual({})
    expect(matchPath('/users', '/Users/')).toEqual({})
    expect(matchPath('/users', '/users/1')).toBeNull()
    expect(matchPath('/', '/')).toEqual({})
  })

  it('captures and decodes :params and {params}', () => {
    expect(matchPath('/users/:id/posts/:postId', '/users/42/posts/a%20b')).toEqual({ id: '42', postId: 'a b' })
    expect(matchPath('/users/{id}', '/users/7')).toEqual({ id: '7' })
    expect(matchPath('/users/:id', '/users')).toBeNull()
  })

  it('supports a trailing wildcard', () => {
    expect(matchPath('/files/*', '/files/a/b/c.txt')).toEqual({ '*': 'a/b/c.txt' })
    expect(matchPath('/files/*', '/files')).toEqual({ '*': '' })
  })
})

describe('findEndpoint', () => {
  const eps = [
    newEndpoint({ id: 'param', method: 'GET', path: '/users/:id' }),
    newEndpoint({ id: 'static', method: 'GET', path: '/users/me' }),
    newEndpoint({ id: 'any', method: 'ANY', path: '/users/me' }),
    newEndpoint({ id: 'wild', method: 'GET', path: '/*' }),
    newEndpoint({ id: 'post', method: 'POST', path: '/users' }),
  ]

  it('prefers static segments over params', () => {
    expect(findEndpoint(eps, 'GET', '/users/me')?.endpoint.id).toBe('static')
    expect(findEndpoint(eps, 'GET', '/users/5')?.endpoint.id).toBe('param')
  })

  it('falls back to ANY and to wildcards', () => {
    expect(findEndpoint(eps, 'DELETE', '/users/me')?.endpoint.id).toBe('any')
    expect(findEndpoint(eps, 'GET', '/anything/else')?.endpoint.id).toBe('wild')
  })

  it('lets HEAD use GET endpoints', () => {
    expect(findEndpoint(eps, 'HEAD', '/users/5')?.endpoint.id).toBe('param')
  })

  it('returns null when nothing matches', () => {
    expect(findEndpoint(eps, 'PUT', '/users')).toBeNull()
    // the GET /* wildcard also covers /users
    expect(pathExists(eps, '/users')).toEqual(['GET', 'POST'])
  })
})

describe('normalizePath', () => {
  it('adds a leading slash, converts {x} to :x and trims slashes', () => {
    expect(normalizePath('users/{id}/')).toBe('/users/:id')
    expect(normalizePath('//a//b')).toBe('/a/b')
    expect(normalizePath('/')).toBe('/')
  })
})
