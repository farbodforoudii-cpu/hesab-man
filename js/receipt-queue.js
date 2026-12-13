// Keep a request until the server confirms it. Network or RPC errors leave it retryable.
export function createReceiptQueue({ load, save, send }) {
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
    flush: () => exclusive(async () => {
      let rows = await load();
      while (rows.length) {
        await send(rows[0]);
        rows = rows.slice(1);
        await save(rows);
      }
    }),
  };
}
