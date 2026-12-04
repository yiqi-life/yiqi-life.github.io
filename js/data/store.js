// 儲存層：只負責把整份資料序列化存取。瀏覽器使用 localStorage，測試使用 MemoryStorage。
export const STORAGE_KEY = 'yiqi-life:v1';

export class StorageError extends Error {
  constructor(message, cause) { super(message); this.name = 'StorageError'; this.cause = cause; }
}

export class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

export function createStore({ storage, key = STORAGE_KEY } = {}) {
  let simulateFailure = false;
  return {
    key,
    get simulateFailure() { return simulateFailure; },
    set simulateFailure(v) { simulateFailure = !!v; },
    load() {
      let text;
      try { text = storage.getItem(key); } catch (e) { throw new StorageError('無法讀取瀏覽器儲存空間（可能是無痕模式或已停用網站資料）', e); }
      if (!text) return null;
      try { return JSON.parse(text); } catch (e) { throw new StorageError('本機資料格式損毀，無法讀取', e); }
    },
    save(state) {
      if (simulateFailure) throw new StorageError('（測試用）模擬儲存失敗：資料未寫入');
      try { storage.setItem(key, JSON.stringify(state)); } catch (e) {
        const quota = e && (e.name === 'QuotaExceededError' || e.code === 22);
        throw new StorageError(quota ? '瀏覽器儲存空間已滿，請刪除部分附件後再試' : '無法寫入瀏覽器儲存空間', e);
      }
    },
    clear() { try { storage.removeItem(key); } catch (e) { throw new StorageError('無法清除本機資料', e); } },
    bytes() { try { return (storage.getItem(key) || '').length * 2; } catch { return 0; } },
  };
}
