// Changes that rewrite nginx config for many hosts at once (SNI passthrough, geo policies) are
// applied one at a time: two of them interleaved would leave nginx with a mix of both.
let queue = Promise.resolve();

/**
 * @param   {Function}  fn  async
 * @returns {Promise}       what fn returns
 */
export const serial = (fn) => {
	const run = queue.then(fn);
	queue = run.catch(() => {});
	return run;
};
