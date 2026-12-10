# 有点准｜GitHub Pages + Supabase

## 在线入口

- 用户网站：`https://xiaoyu123700.github.io/DIAN/`
- 管理后台：`https://xiaoyu123700.github.io/DIAN/admin.html`
- 管理账号：`admin`

密码不写在仓库里。访问密码在管理后台「页面设置」中修改，管理密码在「账号安全」中修改；两者都只以哈希形式保存在 Supabase，仓库和前端代码都不含明文。

## 如何修改题目

1. 打开 GitHub 仓库 `xiaoyu123700/DIAN` 中的 `index.html`。
2. 点击编辑（铅笔图标），搜索 `const QUIZZES`。
3. 每个测评对象包含：
   - `title` / `sub`：卡片标题和说明。
   - `questions`：六道题，每题包含题干 `q` 和选项 `opts`。
   - `types` / `tiers`：结果类型或评分等级。
4. 选项格式为 `['选项文案', '结果类型key']`；恋爱市值测评的选项第二项是分数。
5. 结果解读位于 `OPTION_READS`、`DEEP_READS`、`MARKET_READS` 等常量中，可按原有结构修改。
6. 点击 **Commit changes** 提交到 `main` 分支，GitHub Pages 通常会在几分钟内更新。

注意：每组测评当前固定为六题。增加或删除题目时，需要同步调整结果计算、证据读取和分享数据校验，建议先保留六题结构。

## 如何查看结果数据

### 管理后台（推荐）

打开 `https://xiaoyu123700.github.io/DIAN/admin.html`，登录后可以：

- 查看累计结果、今日新增、平均评分和各测评完成量。
- 按测评筛选结果，查看答案、评分和文字反馈。
- 导出完整 CSV。
- 修改用户访问密码、好评礼内容和管理密码。

### Supabase 数据库

进入 Supabase 项目的 **Table Editor**：

- `ydz_results`：测评结果、答案、评分和反馈。
- `ydz_settings`：密码哈希和好评礼设置。
- `ydz_sessions`：用户及后台会话，过期记录可清理。

表已启用 RLS，匿名公钥无法直接读写；数据只能通过后端 Edge Function 或具备权限的 Supabase 管理账号访问。

## 架构

- `index.html`：移动端用户页面，部署在 GitHub Pages。
- `admin.html`：管理后台，部署在 GitHub Pages。
- `supabase/functions/api/index.ts`：访问密码、结果、评价、分享和后台 API。
- `supabase/migrations/001_initial.sql`：数据库表、索引、RLS 和默认设置。
- Supabase Edge Function 密钥只保存在服务端 Secrets 中，仓库不包含 `service_role`、`sb_secret` 或 Personal Access Token。

## 重新部署后端（需要 Supabase CLI 授权）

```bash
supabase link --project-ref uukhkvbcfjpspatabsbx
supabase db push --remote
supabase functions deploy api --use-api --no-verify-jwt
```

如修改了后端密钥，请通过 Supabase Dashboard → Edge Functions → Secrets 更新 `YDZ_SECRET_KEY`，不要写入前端或 GitHub。
