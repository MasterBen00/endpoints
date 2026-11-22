export const PETSTORE_OAS3 = `
openapi: 3.0.3
info:
  title: Petstore
  version: 1.0.0
servers:
  - url: https://api.example.com/v1
paths:
  /pets:
    get:
      summary: List pets
      parameters:
        - name: limit
          in: query
          schema: { type: integer }
      responses:
        '200':
          description: A list of pets
          headers:
            X-Total-Count:
              schema: { type: integer, example: 42 }
          content:
            application/json:
              schema:
                type: array
                items: { $ref: '#/components/schemas/Pet' }
    post:
      summary: Create a pet
      requestBody:
        content:
          application/json:
            schema: { $ref: '#/components/schemas/NewPet' }
      responses:
        '201':
          description: Created
          content:
            application/json:
              example: { id: 7, name: Rex, tag: dog }
        default:
          description: Unexpected error
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Error' }
  /pets/{petId}:
    get:
      summary: Info for a specific pet
      responses:
        '200':
          description: Expected response to a valid request
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Pet' }
        '404':
          description: Not found
          content:
            application/json:
              examples:
                missing:
                  value: { code: 404, message: Pet not found }
    delete:
      responses:
        '204':
          description: Deleted
components:
  schemas:
    Pet:
      type: object
      required: [id, name]
      properties:
        id: { type: integer, format: int64 }
        name: { type: string }
        tag: { type: string, enum: [dog, cat] }
        owner: { $ref: '#/components/schemas/Owner' }
        createdAt: { type: string, format: date-time }
    Owner:
      type: object
      properties:
        email: { type: string, format: email }
        pets:
          type: array
          items: { $ref: '#/components/schemas/Pet' }
    NewPet:
      allOf:
        - $ref: '#/components/schemas/Pet'
    Error:
      type: object
      properties:
        code: { type: integer }
        message: { type: string, example: Something broke }
`

export const SWAGGER2 = {
  swagger: '2.0',
  info: { title: 'Users API', version: '2' },
  basePath: '/api',
  produces: ['application/json'],
  paths: {
    '/users/{id}': {
      get: {
        operationId: 'getUser',
        parameters: [{ name: 'id', in: 'path', type: 'string', required: true }],
        responses: {
          200: { description: 'OK', schema: { $ref: '#/definitions/User' } },
          404: { description: 'Missing', examples: { 'application/json': { error: 'nope' } } },
        },
      },
    },
  },
  definitions: {
    User: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        email: { type: 'string' },
        age: { type: 'integer', minimum: 18, maximum: 30 },
        active: { type: 'boolean' },
      },
    },
  },
}
