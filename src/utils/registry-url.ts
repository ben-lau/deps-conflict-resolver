/** Parse HTTP registry URLs without embedded credentials or request-specific suffixes. */
export function parseRegistryUrl(value: string): URL {
  const url = new URL(value);
  if (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  )
    return url;
  throw new Error('Invalid registry address');
}
