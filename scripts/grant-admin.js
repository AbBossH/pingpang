import pg from 'pg';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
  console.error('用法：npm run grant-admin -- <已注册邮箱>');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const result = await pool.query(
    "UPDATE players SET admin=true,role='platform_admin',review_status='approved',review_reason=NULL WHERE email=$1",
    [email]
  );
  if (result.rowCount === 0) {
    console.error('该邮箱尚未注册。');
    process.exitCode = 1;
  } else {
    console.log('平台管理员权限已授予。');
  }
} finally {
  await pool.end();
}
