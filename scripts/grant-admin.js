import pg from 'pg';

const identifier = process.argv[2]?.trim();
if (!identifier) {
  console.error('用法：npm run grant-admin -- <手机号 / 微信OpenID / 邮箱 / 选手ID>');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const result = await pool.query(
    `UPDATE players
     SET admin=true,role='platform_admin',review_status='approved',review_reason=NULL
     WHERE phone=$1 OR wechat_openid=$1 OR email=lower($1) OR id::text=$1`,
    [identifier]
  );
  if (result.rowCount === 0) {
    console.error('未找到对应选手记录。');
    process.exitCode = 1;
  } else {
    console.log('平台管理员权限已授予。');
  }
} finally {
  await pool.end();
}
