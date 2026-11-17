const formatter = new Intl.NumberFormat('ar-SA')

export function formatNumber(value: number): string {
  return formatter.format(value)
}
