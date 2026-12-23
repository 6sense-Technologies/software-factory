export interface Metrics {
  increment(name: string, labels: Record<string, string>, value?: number): void;
  observe(name: string, labels: Record<string, string>, value: number): void;
}
