/**
 * Local, dependency-free copy of `extractSessionEventText`.
 *
 * Upstream `@deepseek-ai/dsh-session-query@0.2.2-rc.1` statically imports the
 * `Session` value from `@deepseek-ai/dsh-session`. DSH 0.3.0-rc.4 no longer
 * exports that value, so importing the stale query package crashes the whole
 * fusion host row at module-import time
 * (`SyntaxError: The requested module '@deepseek-ai/dsh-session' does not
 * provide an export named 'Session'`). The only function fusion needs from
 * that package is this pure text extractor; keeping it local removes the
 * incompatible transitive import.
 */
function joinText(parts) {
  return parts.map((part) => String(part ?? '').trim()).filter(Boolean).join('\n')
}

function blockText(block) {
  switch (block && block.type) {
    case 'text': return [block.text]
    case 'tool-call': return [block.name, block.arguments]
    default: return []
  }
}

function contentText(content) {
  return joinText((Array.isArray(content) ? content : []).flatMap(blockText))
}

function turnEndText(reason) {
  if (!reason) return ''
  switch (reason.kind) {
    case 'error': return joinText(['error', reason.error && reason.error.message])
    case 'aborted': return 'aborted'
    case 'max-tokens':
    case 'interrupted': return reason.kind
    default: return ''
  }
}

/** Newline-joined searchable text for one session event. */
export function extractSessionEventText(event) {
  if (!event) return ''
  switch (event.type) {
    case 'user/message': return contentText(event.data && event.data.content)
    case 'assistant/message': return contentText(event.data && event.data.message && event.data.message.content)
    case 'tool/call': return joinText([event.data && event.data.name, event.data && event.data.arguments])
    case 'tool/result': return joinText([
      contentText(event.data && event.data.message && event.data.message.content),
      event.data && event.data.error && event.data.error.name,
      event.data && event.data.error && event.data.error.code,
    ])
    case 'todo/write': return joinText(((event.data && event.data.todos) || []).flatMap((todo) => [todo.status, todo.content]))
    case 'turn/end': return turnEndText(event.data && event.data.reason)
    default: return ''
  }
}
