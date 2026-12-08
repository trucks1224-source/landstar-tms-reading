const assert = require('node:assert/strict');
const test = require('node:test');
const { isFinalRefusal } = require('./bulk-upload');

test('only a final error from the check or post step counts as a refusal', () => {
  const validate = 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/validateBatch/369569';
  const create = 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/createAvailableLoads/369569';
  assert.equal(isFinalRefusal(validate, 500, '{"errors":[{"messages":["Attempted to divide by zero."]}]}'), true);
  assert.equal(isFinalRefusal(create, 400, '{"title":"Bad Request"}'), true);
  // Gateway errors and timeouts: Landstar may still finish, keep waiting as before.
  assert.equal(isFinalRefusal(validate, 504, '<html>Gateway Timeout</html>'), false);
  assert.equal(isFinalRefusal(create, 500, 'Execution Timeout Expired'), false);
  assert.equal(isFinalRefusal(create, 502, ''), false);
  // Success, or another call.
  assert.equal(isFinalRefusal(validate, 204, ''), false);
  assert.equal(isFinalRefusal('https://portal.landstaronline.com/loadboards/v1/bulkUpload', 500, 'x'), false);
});
