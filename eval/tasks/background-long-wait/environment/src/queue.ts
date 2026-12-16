// TODO: bound the queue
export class Queue<T> {
  private items: T[] = [];
  push(x: T) { this.items.push(x); } // TODO: emit an event
  pop(): T | undefined { return this.items.shift(); }
  // TODO: peek
}
