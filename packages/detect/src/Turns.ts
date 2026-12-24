/**
 * One thing at a time, for a model that can't take two at once. An urgent
 * one goes before those still waiting, so it waits for one at most.
 */
export const turns = () => {
  const urgent: Array<() => Promise<void>> = [];
  const waiting: Array<() => Promise<void>> = [];
  let busy = false;

  const next = () => urgent.shift() ?? waiting.shift();

  const run = async () => {
    if (busy) return;

    busy = true;

    for (let turn = next(); turn !== undefined; turn = next()) await turn();

    busy = false;
  };

  return <A>(task: () => Promise<A>, first = false) =>
    new Promise<A>((done, reject) => {
      (first ? urgent : waiting).push(() => task().then(done, reject));
      void run();
    });
};
