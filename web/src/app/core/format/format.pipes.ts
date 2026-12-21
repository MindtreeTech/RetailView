import { Pipe, PipeTransform } from '@angular/core';
import * as f from './format';

@Pipe({ name: 'rvMoney' })
export class MoneyPipe implements PipeTransform {
  /** compact by default ($4.82M); pass 'full' for $68.40 */
  transform(value: number | null | undefined, mode: 'compact' | 'full' = 'compact', decimals = 2): string {
    return mode === 'full' ? f.currency(value, decimals) : f.compactCurrency(value, decimals);
  }
}

@Pipe({ name: 'rvPercent' })
export class PercentPipe implements PipeTransform {
  transform(value: number | null | undefined, decimals = 1, signed = false): string {
    return signed ? f.signedPercent(value, decimals) : f.percent(value, decimals);
  }
}

@Pipe({ name: 'rvPoints' })
export class PointsPipe implements PipeTransform {
  transform(value: number | null | undefined, decimals = 1): string {
    return f.points(value, decimals);
  }
}

@Pipe({ name: 'rvNumber' })
export class NumberPipe implements PipeTransform {
  transform(value: number | null | undefined, mode: 'compact' | 'integer' | 'decimal' = 'integer', decimals = 1): string {
    if (mode === 'compact') return f.compactNumber(value);
    if (mode === 'decimal') return f.decimal(value, decimals);
    return f.integer(value);
  }
}

@Pipe({ name: 'rvDate' })
export class ShortDatePipe implements PipeTransform {
  transform(value: string | null | undefined, withYear = false): string {
    return f.shortDate(value, withYear);
  }
}

@Pipe({ name: 'rvTime' })
export class TimePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return f.timeOfDay(value);
  }
}

@Pipe({ name: 'rvHumanise' })
export class HumanisePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return f.humanise(value);
  }
}

@Pipe({ name: 'rvDuration' })
export class DurationPipe implements PipeTransform {
  transform(value: number | null | undefined): string {
    return f.duration(value);
  }
}

export const FORMAT_PIPES = [
  MoneyPipe,
  PercentPipe,
  PointsPipe,
  NumberPipe,
  ShortDatePipe,
  TimePipe,
  HumanisePipe,
  DurationPipe,
] as const;
