// utils/queue.js — Queue manager with 20-file batching

class DownloadQueue {
  constructor() {
    this.pending  = [];   // waiting items
    this.active   = [];   // currently downloading
    this.done     = [];   // completed/failed
    this.batchNum = 1;
    this.listeners = {};
  }

  // Add items — if >BATCH_SIZE, overflow stays in pending
  enqueue(items) {
    this.pending.push(...items);
    this.emit('queued', { total: this.pending.length });
  }

  // Get next batch of up to BATCH_SIZE items
  nextBatch() {
    const batch = this.pending.splice(0, CONFIG.BATCH_SIZE);
    this.active.push(...batch);
    return batch;
  }

  hasPending() {
    return this.pending.length > 0;
  }

  hasActive() {
    return this.active.length > 0;
  }

  // Mark an item done/failed and remove from active
  complete(id, result) {
    const idx = this.active.findIndex(i => i.id === id);
    if (idx !== -1) {
      const item = this.active.splice(idx, 1)[0];
      this.done.push({ ...item, ...result, finishedAt: new Date().toISOString() });
      this.emit('itemComplete', { id, result, pendingCount: this.pending.length });
    }

    // Auto-load next batch if active is empty and pending remains
    if (this.active.length === 0 && this.pending.length > 0) {
      this.batchNum++;
      const nextBatch = this.nextBatch();
      this.emit('batchStart', { batchNum: this.batchNum, items: nextBatch });
    }
  }

  cancel(id) {
    // Remove from pending
    const pi = this.pending.findIndex(i => i.id === id);
    if (pi !== -1) { this.pending.splice(pi, 1); return; }
    // Signal active cancel
    const ai = this.active.findIndex(i => i.id === id);
    if (ai !== -1) this.emit('cancelRequest', { id });
  }

  cancelAll() {
    const ids = [...this.active.map(i => i.id), ...this.pending.map(i => i.id)];
    this.pending = [];
    ids.forEach(id => this.emit('cancelRequest', { id }));
  }

  getStatus() {
    return {
      pending:  this.pending.length,
      active:   this.active.length,
      done:     this.done.length,
      batchNum: this.batchNum,
    };
  }

  on(event, cb) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(cb);
  }

  emit(event, data) {
    (this.listeners[event] || []).forEach(cb => cb(data));
  }
}

// Singleton
const queue = new DownloadQueue();
