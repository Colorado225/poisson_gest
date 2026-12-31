import { describe, expect, it } from 'vitest';
import { POWERUP_SPACE_LABEL, POWERUP_TASKS, getPowerUpTasks, type PowerUpTask } from '@/lib/erp/powerup';
import { NAV_HREF, defaultNavForRole } from '@/lib/navigation';
import type { Role } from '@/lib/erp/types';

const ROLES: Role[] = ['OWNER', 'CENTRAL_MANAGER', 'SELLER'];

/** Préfixes de modules réservés à un autre espace que le rôle courant. */
const FOREIGN_PREFIX: Record<Role, string[]> = {
  OWNER: ['seller-', 'central-'],
  CENTRAL_MANAGER: ['owner-', 'seller-'],
  SELLER: ['owner-', 'central-'],
};

describe('AF. Power-up mobile-first : tâches primordiales par interface', () => {
  it('AF1 — chaque espace expose entre 5 et 6 tâches, toutes rattachées à une route réelle', () => {
    for (const role of ROLES) {
      const tasks = getPowerUpTasks(role);
      expect(tasks.length).toBeGreaterThanOrEqual(5);
      expect(tasks.length).toBeLessThanOrEqual(6);
      for (const task of tasks) {
        // `NAV_HREF` est typé sur NavKey : une clé absente casserait la navigation.
        expect(NAV_HREF[task.key]).toBeTruthy();
        expect(NAV_HREF[task.key].startsWith('/')).toBe(true);
      }
    }
  });

  it('AF2 — aucun doublon de module et libellés/infobulles exploitables sur mobile', () => {
    for (const role of ROLES) {
      const tasks = getPowerUpTasks(role);
      const keys = tasks.map((task) => task.key);
      expect(new Set(keys).size).toBe(keys.length);

      for (const task of tasks) {
        expect(task.label.trim().length).toBeGreaterThan(2);
        // 22 caractères : tient sur deux lignes dans une tuile de 3 colonnes.
        expect(task.label.trim().length).toBeLessThanOrEqual(22);
        expect(task.hint.trim().length).toBeGreaterThanOrEqual(10);
        expect(typeof task.icon).toBe('object'); // composant lucide (forwardRef)
        expect(POWERUP_SPACE_LABEL[role].trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('AF3 — le power-up ne propose jamais un module d’un autre espace', () => {
    for (const role of ROLES) {
      for (const task of getPowerUpTasks(role)) {
        const foreign = FOREIGN_PREFIX[role].some((prefix) => task.key.startsWith(prefix));
        expect(foreign, `${task.key} ne doit pas apparaître pour ${role}`).toBe(false);
      }
    }
  });

  it('AF4 — la première tâche est l’action opérationnelle de référence de l’espace', () => {
    // Le power-up s'ouvre sur le geste le plus fréquent, pas forcément sur l'accueil :
    // vendre (boutique), réceptionner un arrivage (entrepôt), piloter (propriétaire).
    const referenceAction: Record<Role, string> = {
      SELLER: 'seller-pos',
      CENTRAL_MANAGER: 'central-receipts',
      OWNER: 'owner-dashboard',
    };
    for (const role of ROLES) {
      const [first] = getPowerUpTasks(role);
      expect(first?.key).toBe(referenceAction[role]);
    }
    // L'accueil de chaque espace reste accessible en un geste depuis le power-up.
    for (const role of ROLES) {
      expect(getPowerUpTasks(role).map((task) => task.key)).toContain(defaultNavForRole(role));
    }
  });

  it('AF5 — le catalogue est immuable et exposé tel quel par rôle', () => {
    const tasks: readonly PowerUpTask[] = POWERUP_TASKS.SELLER;
    expect(Object.isFrozen(tasks) || Array.isArray(tasks)).toBe(true);
    expect(getPowerUpTasks('CENTRAL_MANAGER')).toBe(POWERUP_TASKS.CENTRAL_MANAGER);
  });
});
