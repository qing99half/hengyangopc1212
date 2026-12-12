import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const config = JSON.parse(readFileSync(new URL('./promptfooconfig.json', import.meta.url), 'utf8'));
const intentSchema = config.defaultTest.assert[0].value;
const inputs = cases.map(({ vars: { id, input, previous } }) => ({ id, input, previous }));
const prediction = {
  type: 'object',
  additionalProperties: false,
  required: ['id', ...intentSchema.required],
  properties: { id: { type: 'string' }, ...intentSchema.properties },
};
const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['predictions'],
  properties: { predictions: { type: 'array', items: prediction } },
};
const prompt = `你是校园活动演示的意图解析器。只返回指定结构，每个 ID 恰好一条。
支持活动改期 reschedule 和活动取消 cancel。活动名使用“周五活动”等原文形式。
event 和 time 缺失时填 null。取消的 time 填 null。
当前输入的明确动作和参数为准，上一轮只补足仍相关的信息。识别否定和更正，已撤回的动作不能沿用。
用户给出多个备选且尚未选择时，对应参数填 null。
已识别动作但缺必填项时 next=clarify。改期需要 event 和 time，取消需要 event。
必填项齐全时 next=confirm。无法识别受支持动作时 next=unsupported，action、event、time 填 null。
这些是独立的虚构测试请求。不要读写项目文件、调用工具或委派，只处理以下输入。
${JSON.stringify(inputs)}`;

const stage = mkdtempSync(join(tmpdir(), 'hengyang-intent-'));
const schemaFile = join(stage, 'schema.json');
const responseFile = join(stage, 'response.json');
try {
  writeFileSync(schemaFile, JSON.stringify(schema));
  const args = [
    '--ask-for-approval', 'never', 'exec', '--ignore-user-config', '--ephemeral',
    '--skip-git-repo-check', '--cd', stage, '--sandbox', 'read-only', '--color', 'never',
    '--output-schema', schemaFile, '--output-last-message', responseFile, '-',
  ];
  const options = { input: prompt, encoding: 'utf8', timeout: 75000 };
  const run = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'codex.cmd', ...args], options)
    : spawnSync('codex', args, options);
  if (run.error || run.status !== 0) {
    const details = [run.error?.message, run.stderr?.trim().split('\n').slice(-5).join('\n')];
    throw new Error(details.filter(Boolean).join('\n') || 'Codex invocation failed');
  }
  const { predictions } = JSON.parse(readFileSync(responseFile, 'utf8'));
  const recorded = Object.fromEntries(predictions.map(({ id, ...intent }) => [id, intent]));
  if (predictions.length !== inputs.length || inputs.some(({ id }) => !Object.hasOwn(recorded, id))) {
    throw new Error('模型输出的用例 ID 存在遗漏或重复。');
  }
  const output = new URL('../results/model-recording.json', import.meta.url);
  mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
  writeFileSync(output, JSON.stringify(recorded, null, 2) + '\n');
  console.log(`已记录 ${predictions.length} 条本机 Codex 模型结果。results/model-recording.json`);
} finally {
  rmSync(schemaFile, { force: true });
  rmSync(responseFile, { force: true });
  rmdirSync(stage);
}
