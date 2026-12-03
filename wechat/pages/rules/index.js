const api = require('../../api');
const theme = require('../../theme');

Page({
  data: { sections: [], error: '', night: false, largeFont: false, fontLabel: '标准字' },
  onLoad() { return this.load(); },
  onShow() { theme.apply(this); },
  toggleFont() { theme.toggleFont(this); },
  async onPullDownRefresh() {
    try { await this.load(); } finally { wx.stopPullDownRefresh(); }
  },
  async load() {
    try {
      const sections = await api('rating-guide');
      this.setData({ sections, error: '' });
    } catch (error) {
      this.setData({ error: error.message });
    }
  },
});
