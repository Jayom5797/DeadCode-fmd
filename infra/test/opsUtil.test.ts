import { bucketNameFromArn, chunk, groupByService, parseDestroyArgs } from '../src/ops/lib/util';

describe('parseDestroyArgs', () => {
  test('refuses without confirmation', () => {
    expect(() => parseDestroyArgs([])).toThrow(/Refusing/);
  });
  test('refuses a wrong confirmation value', () => {
    expect(() => parseDestroyArgs(['--confirm', 'findmydeal'])).toThrow(/Refusing/);
    expect(() => parseDestroyArgs(['--confirm'])).toThrow(/Refusing/);
  });
  test('accepts exact confirmation', () => {
    expect(parseDestroyArgs(['--confirm', 'FindMyDeal'])).toEqual({ dryRun: false });
  });
  test('dry run needs no confirmation', () => {
    expect(parseDestroyArgs(['--dry-run'])).toEqual({ dryRun: true });
  });
});

describe('arn helpers', () => {
  test('bucket names only from bucket ARNs', () => {
    expect(bucketNameFromArn('arn:aws:s3:::fmd-ledger-123')).toBe('fmd-ledger-123');
    expect(bucketNameFromArn('arn:aws:s3:::fmd-ledger-123/key')).toBeUndefined();
    expect(bucketNameFromArn('arn:aws:dynamodb:ap-south-1:1:table/t')).toBeUndefined();
  });
  test('groups by service', () => {
    const g = groupByService(['arn:aws:s3:::a', 'arn:aws:s3:::b', 'arn:aws:dynamodb:ap-south-1:1:table/t']);
    expect(g.get('s3')).toHaveLength(2);
    expect(g.get('dynamodb')).toHaveLength(1);
  });
  test('chunks', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
