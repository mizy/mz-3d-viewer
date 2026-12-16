export type Command = Readonly<{
  label: string;
  modelIds?: readonly string[];
  run(): void;
  undo(): void;
}>;

export type CommandHistory = Readonly<{
  execute(command: Command): void;
  undo(): boolean;
  redo(): boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  clear(): void;
  forget(modelId: string): void;
}>;

/** Keep the oldest undo and newest redo for a continuous slider gesture. */
type Entry = { command: Command; gesture?: object };

/** @entry Failed operations leave the cursor intact. Removing a model drops its edits. */
export class History implements CommandHistory {
  private done: Entry[] = [];
  private undone: Entry[] = [];
  private replaying = false;

  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }

  execute(command: Command): void {
    this.invoke(() => command.run());
    this.record(command);
  }

  record(command: Command, gesture?: object): void {
    if (this.replaying) return;
    const last = this.done.at(-1);
    if (gesture && last?.gesture === gesture && last.command.modelIds?.[0] === command.modelIds?.[0]) {
      last.command = { ...command, undo: last.command.undo };
    } else {
      this.done.push({ command, gesture });
      if (this.done.length > 100) this.done.shift();
    }
    this.undone.length = 0;
  }

  undo(): boolean { return this.move(this.done, this.undone, "undo"); }
  redo(): boolean { return this.move(this.undone, this.done, "run"); }

  clear(): void { this.done = []; this.undone = []; }

  forget(modelId: string): void {
    const keep = (entry: Entry) => !entry.command.modelIds?.includes(modelId);
    this.done = this.done.filter(keep);
    this.undone = this.undone.filter(keep);
  }

  private move(from: Entry[], to: Entry[], action: "run" | "undo"): boolean {
    const entry = from.at(-1);
    if (!entry) return false;
    this.invoke(() => entry.command[action]());
    from.pop();
    to.push(entry);
    return true;
  }

  private invoke(action: () => void): void {
    if (this.replaying) throw new Error("Cannot execute nested history commands");
    this.replaying = true;
    try { action(); } finally { this.replaying = false; }
  }
}
