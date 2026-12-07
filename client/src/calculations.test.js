import test from 'node:test';
import assert from 'node:assert/strict';
import { getCalculator } from './calculations.js';

test('escada inclui o concreto e a forma do patamar informado', () => {
  const calculator = getCalculator('escada');
  const result = calculator.compute({
    tipo: 'l',
    altura: 3,
    espelho: 17.5,
    piso: 28,
    largura: 1,
    patamarComprimento: 2,
    patamarLargura: 1.2,
  }, 5);

  const concrete = result.items.find((item) => item.label.startsWith('Concreto'));
  const landingArea = result.items.find((item) => item.label === 'Área do patamar');
  const formwork = result.items.find((item) => item.label.startsWith('Fôrma'));

  assert.equal(landingArea.qty, 2.4);
  assert.ok(concrete.qty > 0.25);
  assert.ok(formwork.qty > 2.4);
  assert.ok(result.warnings.some((warning) => warning.includes('Patamar considerado')));
});

test('escada rejeita medidas essenciais nulas', () => {
  const calculator = getCalculator('escada');
  assert.throws(() => calculator.compute({
    tipo: 'reta',
    altura: 3,
    espelho: 0,
    piso: 28,
    largura: 1,
  }, 5), /maiores que zero/);
});

test('número de águas altera a estimativa de cumeeira e calhas', () => {
  const calculator = getCalculator('telhado');
  const base = {
    comprimento: 10,
    largura: 8,
    tipoTelha: 'ceramica',
    inclinacao: 30,
    beiral: 0.5,
  };
  const oneWater = calculator.compute({ ...base, aguas: '1' }, 5);
  const twoWaters = calculator.compute({ ...base, aguas: '2' }, 5);
  const fourWaters = calculator.compute({ ...base, aguas: '4' }, 5);

  assert.equal(oneWater.items.find((item) => item.label === 'Cumeeira').qty, 0);
  assert.equal(twoWaters.items.find((item) => item.label === 'Cumeeira').qty, 11);
  assert.equal(oneWater.items.find((item) => item.label === 'Calha').qty, 11);
  assert.equal(twoWaters.items.find((item) => item.label === 'Calha').qty, 22);
  assert.ok(fourWaters.items.find((item) => item.label === 'Calha').qty > 22);
  assert.ok(fourWaters.warnings.some((warning) => warning.includes('3 ou 4 águas')));
});
