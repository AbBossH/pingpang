const modes = ['auto', 'day', 'night'];
const labels = ['自动', '护眼', '夜间'];
const storageKey = 'pingpang-theme';
const fontStorageKey = 'pingpang-font';

function applyFont(page, fontPref = wx.getStorageSync(fontStorageKey)) {
  const largeFont = fontPref === 'large';
  page.setData({
    largeFont,
    fontLabel: largeFont ? '超大字' : '标准字',
  });
}

function toggleFont(page) {
  const next = page.data.largeFont ? 'standard' : 'large';
  wx.setStorageSync(fontStorageKey, next);
  applyFont(page, next);
  wx.showToast({ title: next === 'large' ? '已开启超大字' : '已切回标准字', icon: 'none' });
}

function apply(page, preference = wx.getStorageSync(storageKey)) {
  const index = Math.max(0, modes.indexOf(preference));
  const hour = new Date().getHours();
  const night = modes[index] === 'night' || (index === 0 && (hour < 7 || hour >= 19));
  const backgroundColor = night ? '#0d121c' : '#f6f4ef';
  page.setData({ night, themeIndex: index, themeLabel: labels[index] });
  applyFont(page);
  wx.setNavigationBarColor({
    frontColor: night ? '#ffffff' : '#000000',
    backgroundColor,
  });
  wx.setBackgroundColor({ backgroundColor });
}

function select(page, index) {
  const mode = modes[Number(index)];
  if (!mode) return;
  wx.setStorageSync(storageKey, mode);
  apply(page, mode);
}

module.exports = { apply, select, toggleFont, applyFont, labels };
