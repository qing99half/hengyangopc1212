// This small rule-based adapter is a repeatable fixture for the tooling.
// For a real product, replace it with the application intent endpoint.
function parseAction(text) {
  const negative = /(?:不要|别|不想|不是)(?:取消|改期|改到|改时间|换时间)/gu;
  const affirmative = text.replace(negative, '');
  const actions = affirmative.match(/取消|改期|改到|改时间|换时间/gu) ?? [];
  const action = actions.at(-1);
  if (action === '取消') return 'cancel';
  if (action) return 'reschedule';
  return affirmative === text ? undefined : null;
}

function pickSlot(input, previous, pattern) {
  const matches = input.match(pattern) ?? [];
  if (new Set(matches).size > 1 && /或者|还是|或是/u.test(input)) return null;
  return matches.at(-1) ?? previous.match(pattern)?.at(-1) ?? null;
}

export function resolveIntent({ input, previous = '' }) {
  const currentAction = parseAction(input);
  const action = currentAction === undefined ? (parseAction(previous) ?? null) : currentAction;
  if (action === null) {
    return { action, event: null, time: null, next: 'unsupported' };
  }
  const event = pickSlot(input, previous, /周[五六日]活动/gu);
  const time = action === 'reschedule' ? pickSlot(input, previous, /上午|下午|晚上/gu) : null;
  const complete = event !== null && (action === 'cancel' || time !== null);
  return { action, event, time, next: complete ? 'confirm' : 'clarify' };
}
