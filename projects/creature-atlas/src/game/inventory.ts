export type ToolWeaponId =
  | 'magnifier'
  | 'sword'
  | 'shotgun'
  | 'bazooka'
  | 'grapple'
  | 'guitar'
  | 'lantern'
  | 'pickaxe'
  | 'nuke';

export type ResourceItemId = 'crystal_shard';

export type ItemId = ToolWeaponId | ResourceItemId;

export interface ItemDef {
  id: ItemId;
  name: string;
  shortName: string;
  icon: string;
  accent: string;
  category: 'tool' | 'resource';
  stackable: boolean;
  maxStack: number;
  description: string;
}

export interface InventorySlot {
  itemId: ItemId;
  count: number;
}

export const HOTBAR_SIZE = 10;
export const BAG_SIZE = 30;
export const TOTAL_INVENTORY_SLOTS = HOTBAR_SIZE + BAG_SIZE;

export const ITEMS: Record<ItemId, ItemDef> = {
  magnifier: {
    id: 'magnifier',
    name: 'Field Magnifier',
    shortName: 'Identify',
    icon: '◎',
    accent: '#38e8d6',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Aim and hold M2 to zoom & catalog xenobiology specimens.',
  },
  sword: {
    id: 'sword',
    name: 'Plasma Blade',
    shortName: 'Sword',
    icon: '⚔',
    accent: '#60a5fa',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Fast forward melee slash with lunge impulse.',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Scattergun',
    shortName: 'Shotgun',
    icon: '✸',
    accent: '#fbbf24',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Heavy close-range pellet spread.',
  },
  bazooka: {
    id: 'bazooka',
    name: 'Rocket Launcher',
    shortName: 'RPG',
    icon: '➤',
    accent: '#fb7185',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Explosive rocket projectile with blast knockback.',
  },
  grapple: {
    id: 'grapple',
    name: 'Grapple Hook',
    shortName: 'Grapple',
    icon: '⚓',
    accent: '#2dd4bf',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Latch onto terrain or tree canopies and swing across chasms.',
  },
  guitar: {
    id: 'guitar',
    name: 'Bio-Guitar',
    shortName: 'Guitar',
    icon: '♪',
    accent: '#f472b6',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Aim pitch to fret notes (M1 strum, M2 riff); attracts nearby wildlife.',
  },
  lantern: {
    id: 'lantern',
    name: 'Field Lantern',
    shortName: 'Lantern',
    icon: '☼',
    accent: '#fbbf24',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Warm portable light; M1 places it down, R recalls from anywhere.',
  },
  pickaxe: {
    id: 'pickaxe',
    name: 'Crystal Pickaxe',
    shortName: 'Pickaxe',
    icon: '⛏',
    accent: '#38bdf8',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'Hold M1 on crystal spires to fracture and harvest Crystal Shards.',
  },
  nuke: {
    id: 'nuke',
    name: 'Orbital Strike Button',
    shortName: 'Nuke',
    icon: '☢',
    accent: '#f97316',
    category: 'tool',
    stackable: false,
    maxStack: 1,
    description: 'M1 marks target, M1 again confirms orbital warhead drop, M2 cancels.',
  },
  crystal_shard: {
    id: 'crystal_shard',
    name: 'Crystal Shard',
    shortName: 'Crystal',
    icon: '◆',
    accent: '#67e8f9',
    category: 'resource',
    stackable: true,
    maxStack: 99,
    description: 'Luminous prismatic mineral harvested from fractured crystal spires.',
  },
};

export function isToolWeapon(id: ItemId): id is ToolWeaponId {
  return ITEMS[id].category === 'tool';
}

export function createDefaultInventory(): Array<InventorySlot | null> {
  const slots: Array<InventorySlot | null> = new Array(TOTAL_INVENTORY_SLOTS).fill(null);
  const starterHotbar: ItemId[] = [
    'magnifier',
    'sword',
    'shotgun',
    'bazooka',
    'grapple',
    'guitar',
    'lantern',
    'pickaxe',
    'nuke',
  ];
  for (let i = 0; i < starterHotbar.length; i++) {
    slots[i] = { itemId: starterHotbar[i], count: 1 };
  }
  return slots;
}

export function moveOrSwapSlots(
  slots: ReadonlyArray<InventorySlot | null>,
  fromIdx: number,
  toIdx: number,
): Array<InventorySlot | null> {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= slots.length ||
    toIdx >= slots.length
  ) {
    return slots.slice();
  }
  const src = slots[fromIdx];
  if (!src) return slots.slice();

  const next = slots.slice();
  const dst = next[toIdx];
  if (dst && dst.itemId === src.itemId && ITEMS[src.itemId].stackable) {
    const maxStack = ITEMS[src.itemId].maxStack;
    const space = maxStack - dst.count;
    if (space > 0) {
      const moved = Math.min(space, src.count);
      next[toIdx] = { itemId: dst.itemId, count: dst.count + moved };
      const rem = src.count - moved;
      next[fromIdx] = rem > 0 ? { itemId: src.itemId, count: rem } : null;
      return next;
    }
  }

  next[toIdx] = src;
  next[fromIdx] = dst;
  return next;
}

const INVENTORY_STORAGE_KEY = 'hakki_inventory_v1';

export function loadInventory(): Array<InventorySlot | null> {
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY);
    if (!raw) return createDefaultInventory();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length !== TOTAL_INVENTORY_SLOTS) {
      return createDefaultInventory();
    }
    return parsed.map((entry): InventorySlot | null => {
      if (!entry || typeof entry !== 'object') return null;
      const itemId = (entry as { itemId?: unknown }).itemId;
      const count = (entry as { count?: unknown }).count;
      if (typeof itemId !== 'string' || !(itemId in ITEMS)) return null;
      const def = ITEMS[itemId as ItemId];
      const safeCount =
        typeof count === 'number' && Number.isFinite(count)
          ? Math.max(1, Math.min(def.stackable ? def.maxStack : 1, Math.floor(count)))
          : 1;
      return { itemId: itemId as ItemId, count: safeCount };
    });
  } catch {
    return createDefaultInventory();
  }
}

export function saveInventory(slots: ReadonlyArray<InventorySlot | null>): void {
  try {
    localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(slots));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function canAddItemToInventory(
  slots: ReadonlyArray<InventorySlot | null>,
  itemId: ItemId,
  count = 1,
): number {
  const safeCount = Number.isFinite(count) ? Math.floor(count) : 0;
  if (safeCount <= 0) return 0;
  const def = ITEMS[itemId];
  let capacity = 0;
  if (def.stackable) {
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s && s.itemId === itemId && s.count < def.maxStack) {
        capacity += def.maxStack - s.count;
      }
    }
  }
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i]) {
      capacity += def.stackable ? def.maxStack : 1;
    }
  }
  return Math.min(safeCount, capacity);
}

export function addItemToInventory(
  slots: ReadonlyArray<InventorySlot | null>,
  itemId: ItemId,
  count = 1,
): { slots: Array<InventorySlot | null>; added: number } {
  const safeCount = Number.isFinite(count) ? Math.floor(count) : 0;
  const next = slots.map((s) => (s ? { ...s } : null));
  if (safeCount <= 0) return { slots: next, added: 0 };
  const def = ITEMS[itemId];
  let remaining = safeCount;

  // 1. Top up existing partial stacks (preferring bag or hotbar wherever already present)
  if (def.stackable) {
    for (let i = 0; i < next.length && remaining > 0; i++) {
      const s = next[i];
      if (s && s.itemId === itemId && s.count < def.maxStack) {
        const take = Math.min(remaining, def.maxStack - s.count);
        s.count += take;
        remaining -= take;
      }
    }
  }

  // 2. Place resources into bag slots (10..39) first so they don't clutter empty hotbar slots, then hotbar if bag full
  const order: number[] = [];
  if (def.category === 'resource') {
    for (let i = HOTBAR_SIZE; i < next.length; i++) order.push(i);
    for (let i = 0; i < HOTBAR_SIZE; i++) order.push(i);
  } else {
    for (let i = 0; i < next.length; i++) order.push(i);
  }

  for (const idx of order) {
    if (remaining <= 0) break;
    if (!next[idx]) {
      const take = def.stackable ? Math.min(remaining, def.maxStack) : 1;
      next[idx] = { itemId, count: take };
      remaining -= take;
    }
  }

  return { slots: next, added: safeCount - remaining };
}
