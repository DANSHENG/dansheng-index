# 投稿

## 不用 Git

打开[投稿页](https://dansheng.github.io/dansheng-index/submit.html)，填课程和类型，写正文或者选文件，再到打开的 GitHub 页面提交。机器人会检查有没有重复、有没有学号，人工审核后收录。

也可以直接[新建投稿 Issue](https://github.com/DANSHENG/dansheng-index/issues/new?template=submit.yml)。改投稿就编辑那个 Issue，撤下就在里面留言。

## 用 PR

| 要做的事 | 改哪里 |
| --- | --- |
| 加一个公开链接 | `lists/links.json`，加一行 |
| 加一个仓库或网站 | `sources.json`，见 [README](README.md#增加来源) |
| 改正课程或类型 | `sources.json` 里那个来源的 `courses`、`exam` 等字段 |

`lists/links.json` 的一行：

```json
{ "title": "2025 秋 期末回忆题", "course": "线性代数", "url": "https://…", "type": "recollection", "teacher": "教师姓名" }
```

`type` 见 README 里的 `kind`；`teacher` 可以不写；`file` 是文件直链，没有就不写。课程名用网页上已有的写法，年份、学期、期中期末写在 `title` 里。

提交前运行 `npm test`，会检查清单的格式、类型和学号。不要把文件本身放进仓库。

## 可以交什么

- 自己写的，或者有权分享的。老师说明不外传的材料、考试还没结束的题目、正式出版的教材不收。
- 去掉姓名、学号、手机号和成绩。
- 来源要不登录就能打开。

## 审核

给 Issue 加「收录」标签，机器人把它写进 `lists/community.json` 并重新发布；去掉标签就撤下。收录的是加标签那一刻的课程、类型和链接，之后再编辑 Issue 不会改动索引，要更新就去掉标签再加一次。
