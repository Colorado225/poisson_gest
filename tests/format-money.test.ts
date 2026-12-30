import { describe, expect, it } from 'vitest';
import {
  assertIntegerAmount,
  computeCogs,
  computeCoverageDays,
  computeDiscountPerUnit,
  computeLineAmounts,
  computeLineTotal,
  computeSellThroughRate,
  quantityMultiplier,
} from '@/lib/money';
import { formatFcfa, formatNumberFr, formatQty } from '@/lib/erp/format';

describe('Règles monétaires et formatage', () => {
  it('les montants FCFA sont des entiers sans décimale', () => {
    expect(() => assertIntegerAmount(1_234.6)).toThrow();
    expect(() => assertIntegerAmount(-5)).toThrow();
    expect(() => assertIntegerAmount(1_235)).not.toThrow();
    const formatted = formatFcfa(12_345);
    expect(formatted).not.toMatch(/[.,]\d{2}\s*F/);
    expect(formatted).toMatch(/12\s?345/);
  });

  it('les quantités KG sont manipulées en grammes entiers', () => {
    expect(quantityMultiplier(1_500, 'KG')).toBe(1.5);
    expect(quantityMultiplier(3, 'PIECE')).toBe(3);
    expect(() => quantityMultiplier(1.5, 'KG')).toThrow();
    expect(Number.isInteger(1_500)).toBe(true);
  });

  it('une ligne PIECE se calcule à la pièce, une ligne KG au gramme', () => {
    expect(computeLineTotal(3, 'PIECE', 5_000)).toBe(15_000);
    expect(computeLineTotal(1_500, 'KG', 4_200)).toBe(Math.round(1.5 * 4_200));

    const discounted = computeLineAmounts({
      qty: 3,
      unit: 'PIECE',
      normalUnitPrice: 5_000,
      discountPerUnit: 750,
    });
    expect(discounted.lineTotal).toBe(12_750);
    expect(discounted.lineDiscountTotal).toBe(2_250);
    expect(discounted.finalUnitPrice).toBe(4_250);
  });

  it('la remise est plafonnée au prix normal', () => {
    expect(computeDiscountPerUnit(5_000, 'PERCENTAGE', 15)).toBe(750);
    expect(computeDiscountPerUnit(1_000, 'FIXED_AMOUNT', 2_000)).toBe(1_000);
    expect(computeDiscountPerUnit(5_000, 'PERCENTAGE', 0)).toBe(0);
  });

  it('le COGS additionne le coût réel des lots consommés', () => {
    expect(
      computeCogs(
        [
          { qty: 2, unitCost: 3_500 },
          { qty: 1, unitCost: 3_800 },
        ],
        'PIECE'
      )
    ).toBe(10_800);

    expect(computeCogs([{ qty: 1_000, unitCost: 3_000 }], 'KG')).toBe(3_000);
  });

  it('les indicateurs ne divisent jamais par zéro', () => {
    expect(computeSellThroughRate(5, 0)).toBeNull();
    expect(computeSellThroughRate(5, 20)).toBe(25);
    expect(computeCoverageDays(10, 0)).toBeNull();
    expect(computeCoverageDays(10, 2)).toBe(5);
  });

  it('les quantités affichées respectent l’unité', () => {
    expect(formatQty(2_500, 'KG')).toMatch(/2,5|2\.5/);
    expect(formatQty(3, 'PIECE')).toMatch(/3/);
    expect(formatNumberFr(12_345.678, 1)).toMatch(/12\s?345,7/);
  });
});
