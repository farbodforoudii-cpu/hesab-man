// Keep a request until the server confirms it. Network or RPC errors leave it retryable.
export function createReceiptQueue({ load, save, send, permanent = () => false }) {
  let serial = Promise.resolve();
  function exclusive(task) {
    const next = serial.then(task);
    serial = next.catch(() => {});
    return next;
  }
  return {
    pending: () => exclusive(async () => (await load()).length),
    add: request => exclusive(async () => {
      const rows = await load();
      const prior = rows.find(row => row.series === request.series);
      if (prior) {
        if (JSON.stringify(prior) !== JSON.stringify(request)) throw Error('Receipt already queued');
        return;
      }
      await save([...rows, request]);
    }),
    reviewCount: () => exclusive(async () => (await load()).filter(row => row.review).length),
    clearReview: () => exclusive(async () => save((await load()).filter(row => !row.review))),
    flush: () => exclusive(async () => {
      let rows = await load();
      for (const row of rows.filter(item => !item.review)) {
        try {
          await send(row);
          rows = rows.filter(item => item !== row);
        } catch (error) {
          if (!permanent(error)) throw error;
          rows = rows.map(item => item === row ? { ...item, review: true } : item);
        }
        await save(rows);
      }
    }),
  };
}
