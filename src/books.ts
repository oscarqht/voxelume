export type Book = { title: string; author: string; pages: string[] }
export function writtenBook(book: Book) {
  const text = (s: string, max: number) => typeof s === 'string' && s.length <= max
  if (!text(book?.title,32) || !text(book.author,64) || !Array.isArray(book.pages) || !book.pages.length ||
    book.pages.length > 100 || !book.pages.every(s => text(s,1024))) throw Error('Invalid written book.')
  return { 'minecraft:written_book_content': { title: {raw:book.title}, author:book.author,
    pages: book.pages.map(page => JSON.stringify({text:page})) } }
}
