/**
 * Mode resolution (Requirements 23.1, 23.2, 27.4, 34.22, 34.23). Pure and total: it never throws,
 * never reads storage, never touches the network, and never returns a credential value (only setting
 * names).
 *
 * Live Mode is derived from the saved credentials. There is no separate Live Mode switch:
 * - No credentials at all: Mock Mode with the mock home and `agent: 'mock'`, which means no agent
 *   at all (Requirement 33.17: `selectAgentBackend` returns none, and the Hermes chip reads "Not
 *   configured"). Zero configuration works, and forgetting the credentials lands here again.
 * - At least one complete set, Home Assistant (`ha_url` and `ha_token`) or Hermes (`hermes_url` and
 *   `hermes_key`): Live Mode.
 *   - Home Assistant complete: `home` is `live`. Otherwise the mock home stays.
 *   - Hermes complete: `agent` is `live`. Otherwise `absent`, so Tier 2 is unavailable. No stand-in
 *     agent is substituted, because it would misrepresent reality.
 * - Only incomplete sets: stays Mock.
 *
 * `missing` names the absent settings of a half-entered pair (one value of the two), because that is
 * an error worth reporting. A pair left empty just means that integration is not configured. A value
 * that is empty or only whitespace counts as missing. `missing` is in a fixed order.
 */
import { hasValue, type Credentials } from './credentials.js';
import type { BackendSettingName } from '../../backends/types.js';

export interface ModeState {
  mode: 'mock' | 'live';
  home: 'mock' | 'live';
  agent: 'mock' | 'live' | 'absent';
  /** Setting names only, never values. */
  missing: BackendSettingName[];
}

const HA_KEYS: readonly BackendSettingName[] = ['ha_url', 'ha_token'];
const HERMES_KEYS: readonly BackendSettingName[] = ['hermes_url', 'hermes_key'];

function absent(creds: Partial<Credentials>, keys: readonly BackendSettingName[]): BackendSettingName[] {
  return keys.filter((key) => !hasValue(creds[key]));
}

/** The absent settings of a pair when the user filled in exactly one of the two. */
function halfEntered(missing: BackendSettingName[], keys: readonly BackendSettingName[]): BackendSettingName[] {
  return missing.length > 0 && missing.length < keys.length ? missing : [];
}

export function resolveMode(creds: Partial<Credentials>): ModeState {
  const haMissing = absent(creds, HA_KEYS);
  const hermesMissing = absent(creds, HERMES_KEYS);
  const haComplete = haMissing.length === 0;
  const hermesComplete = hermesMissing.length === 0;
  const missing = [...halfEntered(haMissing, HA_KEYS), ...halfEntered(hermesMissing, HERMES_KEYS)];

  if (!haComplete && !hermesComplete) {
    return { mode: 'mock', home: 'mock', agent: 'mock', missing };
  }
  return {
    mode: 'live',
    home: haComplete ? 'live' : 'mock',
    agent: hermesComplete ? 'live' : 'absent',
    missing,
  };
}
