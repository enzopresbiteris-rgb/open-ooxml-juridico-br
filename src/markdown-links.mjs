import { parse, postprocess, preprocess } from 'micromark';

// A part is the reference scope. The parser builds an in-memory token stream.
const MAX_MARKDOWN_LENGTH = 500_000;

export function locateMarkdownLinks(paragraphs) {
  const linkedParagraphs = new Set();
  if (!paragraphs.some(({ text }) => text.includes('[') && text.includes(']') ||
      text.includes('<') && text.includes('>'))) {
    return { linkedParagraphs, overLimit: false };
  }

  const starts = [];
  let length = 0;
  for (const { text } of paragraphs) {
    starts.push(length);
    length += text.length;
    if (length > MAX_MARKDOWN_LENGTH) return { linkedParagraphs, overLimit: true };
    length += 2;
  }

  const source = paragraphs.map(({ text }) => text).join('\n\n');
  const events = postprocess(parse().document().write(preprocess()(source, undefined, true)));
  // micromark strips a leading BOM before computing offsets.
  const bomLength = source.startsWith('\ufeff') ? 1 : 0;
  let index = 0;
  for (const [event, token] of events) {
    if (event !== 'enter' || token.type !== 'link' && token.type !== 'autolink') continue;
    while (starts[index + 1] <= token.start.offset + bomLength) index++;
    linkedParagraphs.add(paragraphs[index].paragraph);
  }
  return { linkedParagraphs, overLimit: false };
}
