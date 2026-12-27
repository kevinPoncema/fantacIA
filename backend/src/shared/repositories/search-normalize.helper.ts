const ACCENTED_CHARS = 'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ';
const UNACCENTED_CHARS = 'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC';

export function buildAccentInsensitiveSqlExpression(
  columnExpression: string,
): string {
  return `LOWER(TRANSLATE(${columnExpression}, '${ACCENTED_CHARS}', '${UNACCENTED_CHARS}'))`;
}

export function normalizeSearchPattern(rawSearch: string): string {
  const normalized = rawSearch
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return `%${normalized}%`;
}
