import { readFileSync } from 'node:fs';
import { resolveIntent } from '../demo/intent.mjs';

export default class IntentProvider {
  constructor() {
    const recordingPath = process.env.HACKATHON_INTENT_RECORDING;
    this.recorded = recordingPath ? JSON.parse(readFileSync(recordingPath, 'utf8')) : null;
    this.endpoint = process.env.HACKATHON_INTENT_URL;
    if (this.recorded && this.endpoint) {
      throw new Error('Select a recording or an endpoint.');
    }
  }

  id() {
    if (this.recorded) return 'recorded-model-intents';
    return this.endpoint ? 'application-intent-http' : 'local-rule-fixture';
  }

  async callApi(_prompt, { vars }) {
    const { input, previous, id } = vars;
    let output;
    if (this.recorded) {
      if (!Object.hasOwn(this.recorded, id)) throw new Error('Missing recording for case ' + id);
      output = this.recorded[id];
    } else if (this.endpoint) {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input, previous }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Intent endpoint returned HTTP ' + response.status);
      output = await response.json();
    } else {
      output = resolveIntent({ input, previous });
    }
    return { output: JSON.stringify(output) };
  }
}
