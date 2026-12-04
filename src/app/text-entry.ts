/**
 * Text entry (tasks 33.9, 34.6, Requirements 33.52 to 33.58, 34.57, 34.65): what happens when the HUD_Menu
 * Ask Hermes tile or the spoken "ask hermes" opens the System_Keyboard, and where the typed text goes.
 *
 * Ask Hermes is the only reason the keyboard opens. The typed text goes to Hermes as one run
 * (`VoiceLoop.askHermes`, the task 34.5 path), and the reply shows in Capri's Speech_Bubble after her
 * thinking line. Text typed anywhere else is never sent to Hermes, and there is no keyboard for
 * typing commands to Capri (the HUD "Type" button is gone).
 *
 * While Hermes is not connected the keyboard does not open: Capri says the in-character not-connected
 * line (task 33.4, Requirement 34.59). Without the System_Keyboard nothing opens and the
 * Transcript_Bubble says text entry is unavailable (the HUD_Menu hides the tile, Requirement 33.54).
 *
 * The typed text is shown in the Transcript_Bubble like heard words, and never logged.
 * No DOM and no Three.js here, so it runs under Node with a fake keyboard.
 */
import { TEXT_ENTRY_UNAVAILABLE } from '../domain/hud/hud-view.js';
import type { SystemKeyboardPort } from '../ui/system-keyboard.js';
import type { Logger } from './logger.js';

/** The keyboard field's placeholder. */
export const ASK_HERMES_PROMPT = 'Ask Hermes anything';

/** What an `open` came to. */
export type TextEntryOutcome = 'submitted' | 'cancelled' | 'not_connected' | 'unsupported';

export interface TextEntryDeps {
  readonly keyboard: SystemKeyboardPort;
  /** Where the submitted text goes. `VoiceLoop.askHermes` provides it. */
  readonly ask: (text: string) => Promise<void>;
  readonly isHermesConnected: () => boolean;
  /** Capri says the not-connected line (Persona `hermes_not_connected`). */
  readonly sayNotConnected: () => void;
  /** Show a short line in the Transcript_Bubble: the prompt, a note, or the typed words. */
  readonly showLine: (text: string) => void;
  readonly logger: Logger;
}

export class TextEntry {
  constructor(private readonly deps: TextEntryDeps) {}

  /** The System_Keyboard can show now. The HUD_Menu hides the Ask Hermes tile when it cannot. */
  get available(): boolean {
    return this.deps.keyboard.supported;
  }

  get isOpen(): boolean {
    return this.deps.keyboard.isOpen;
  }

  /**
   * Open the keyboard for Ask Hermes and send the text. Resolves once the text was handed on (the run
   * itself may still be going), or straight away when nothing opened.
   */
  async open(): Promise<TextEntryOutcome> {
    const { keyboard, logger } = this.deps;
    if (!this.deps.isHermesConnected()) {
      logger.info('text entry: Ask Hermes while Hermes is not connected');
      this.deps.sayNotConnected();
      return 'not_connected';
    }
    if (!keyboard.supported) {
      logger.info('text entry: the system keyboard is not available');
      this.deps.showLine(TEXT_ENTRY_UNAVAILABLE);
      return 'unsupported';
    }
    // A prompt that is still open (its keyboard may never have shown) is replaced, never stacked.
    this.deps.showLine(`${ASK_HERMES_PROMPT}: type, then Done`);
    const result = await keyboard.open(ASK_HERMES_PROMPT);
    if (result.kind !== 'submitted') {
      logger.info(`text entry: closed without text (${result.reason})`);
      return 'cancelled';
    }
    logger.info('text entry: text sent to Hermes');
    this.deps.showLine(result.text);
    await this.deps.ask(result.text);
    return 'submitted';
  }
}
