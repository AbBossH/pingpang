const modes = ['auto', 'day', 'night'];
const labels = ['自动', '白天', '夜间'];
const storageKey = 'pingpang-theme';

function apply(page, preference = wx.getStorageSync(storageKey)) {
  const index = Math.max(0, modes.indexOf(preference));
  const hour = new Date().getHours();
  const night = modes[index] === 'night' || (index === 0 && (hour < 7 || hour >= 19));
  const backgroundColor = night ? '#171a1c' : '#f3f1ec';
  page.setData({ night, themeIndex: index, themeLabel: labels[index] });
  wx.setNavigationBarColor({
    frontColor: night ? '#ffffff' : '#000000',
    backgroundColor
  });
  wx.setBackgroundColor({ backgroundColor });
}

function select(page, index) {
  const mode = modes[Number(index)];
  if (!mode) return;
  wx.setStorageSync(storageKey, mode);
  apply(page, mode);
}

module.exports = { apply, select, labels };
