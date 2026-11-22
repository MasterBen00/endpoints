export const SAMPLE_SPEC = `openapi: 3.0.3
info:
  title: Bookshop API
  version: 1.2.0
servers:
  - url: https://api.bookshop.example/v1
paths:
  /books:
    get:
      summary: List books
      parameters:
        - { name: limit, in: query, schema: { type: integer, maximum: 50 } }
      responses:
        '200':
          description: A page of books
          headers:
            X-Total-Count:
              schema: { type: integer, example: 128 }
          content:
            application/json:
              schema:
                type: array
                items: { $ref: '#/components/schemas/Book' }
    post:
      summary: Add a book
      requestBody:
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Book' }
      responses:
        '201':
          description: Created
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Book' }
        '422':
          description: Validation failed
          content:
            application/json:
              example: { error: validation_failed, fields: [title] }
  /books/{bookId}:
    get:
      summary: Get one book
      parameters:
        - { name: bookId, in: path, required: true, schema: { type: string } }
      responses:
        '200':
          description: The book
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Book' }
        '404':
          description: Not found
          content:
            application/json:
              example: { error: not_found, message: No book with that id }
    delete:
      summary: Remove a book
      responses:
        '204': { description: Deleted }
  /authors/{authorId}:
    get:
      summary: Get an author
      responses:
        '200':
          description: The author
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Author' }
components:
  schemas:
    Book:
      type: object
      required: [id, title]
      properties:
        id: { type: string, format: uuid }
        title: { type: string, example: The Pragmatic Programmer }
        isbn: { type: string, example: 978-0135957059 }
        price: { type: number }
        currency: { type: string }
        inStock: { type: boolean }
        tags: { type: array, items: { type: string, enum: [software, classic, bestseller] } }
        author: { $ref: '#/components/schemas/Author' }
        publishedAt: { type: string, format: date }
    Author:
      type: object
      properties:
        id: { type: integer }
        name: { type: string }
        email: { type: string, format: email }
        country: { type: string }
        avatarUrl: { type: string }
`
