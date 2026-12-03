const { apiBase, cloudEnv, cloudService } = require('./config');

module.exports = async function request(path, data) {
  const sessionKey = cloudEnv ? 'clubSession:' + cloudEnv + ':' + cloudService : 'clubSession';
  const session = wx.getStorageSync(sessionKey);
  const method = data === undefined ? 'GET' : 'POST';
  const header = { 'content-type': 'application/json' };
  let response;
  if (cloudEnv) {
    if (!wx.cloud || !wx.cloud.callContainer) throw new Error('请更新微信后再访问赛事服务');
    header['X-WX-SERVICE'] = cloudService;
    header['X-Club-Client'] = 'miniprogram';
    if (session) header.Authorization = 'Bearer ' + session;
    try {
      response = await wx.cloud.callContainer({
        config: { env: cloudEnv }, path: '/api/' + path, method, header, data
      });
    } catch {
      throw new Error('云端赛事服务连接失败，请下拉刷新重试');
    }
  } else {
    if (session) header.Cookie = session;
    response = await new Promise((resolve, reject) => wx.request({
      url: apiBase + path, method, header, data, success: resolve,
      fail() { reject(new Error('连接失败，请检查服务地址和网络后下拉刷新')); }
    }));
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error((response.data && response.data.error) || '请求失败，请刷新重试');
  }
  if (path === 'login' || path === 'register') {
    if (cloudEnv) {
      const token = response.data && response.data.sessionToken;
      if (!/^[a-f0-9]{64}$/.test(token || '')) throw new Error('登录会话无效，请核对云端服务版本');
      wx.setStorageSync(sessionKey, token);
      return { ok: true };
    }
    const headers = response.header || {};
    const cookies = [].concat(response.cookies || [], headers['Set-Cookie'] || headers['set-cookie'] || []);
    const cookie = cookies.join('; ').match(/(?:^|[;,]\s*)club_session=([a-f0-9]{64})/);
    if (cookie) wx.setStorageSync(sessionKey, 'club_session=' + cookie[1]);
  }
  if (path === 'logout') wx.removeStorageSync(sessionKey);
  return response.data;
};
