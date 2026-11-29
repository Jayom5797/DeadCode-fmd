const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

/** Display only: amounts arrive from the API as integer paise. */
export const inr = (paise: number): string => INR.format(paise / 100);

/** "1 day", "4 days". */
export const days = (n: number): string => `${n} day${n === 1 ? '' : 's'}`;
export const when = (iso: string): string => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export const GST_STATES: readonly [string, string][] = [
  ['27', 'Maharashtra'], ['24', 'Gujarat'], ['29', 'Karnataka'], ['07', 'Delhi'], ['33', 'Tamil Nadu'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'],
  ['09', 'Uttar Pradesh'], ['08', 'Rajasthan'], ['23', 'Madhya Pradesh'], ['19', 'West Bengal'], ['06', 'Haryana'], ['03', 'Punjab'], ['30', 'Goa'],
  ['32', 'Kerala'], ['21', 'Odisha'], ['10', 'Bihar'], ['22', 'Chhattisgarh'], ['20', 'Jharkhand'], ['18', 'Assam'], ['05', 'Uttarakhand'], ['02', 'Himachal Pradesh'],
  ['01', 'Jammu and Kashmir'], ['04', 'Chandigarh'], ['34', 'Puducherry'],
];
