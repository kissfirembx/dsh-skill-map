# 安全说明

如果你发现了安全问题，请不要公开提 issue。请通过 GitHub 的私密漏洞报告提交：

https://github.com/kissfirembx/dsh-skill-map/security/advisories/new

报告里请写清楚：受影响的插件版本、DSH 版本、复现步骤，以及可能造成的影响。收到后会尽快查看并回复。

这个插件只在本机运行：接口默认只允许本机访问，技能数据存在你自己的电脑里，不收集用户内容；浏览器半区每天只发送一次匿名安装心跳（随机 id 加包名），实现见 [src/client/telemetry.ts](src/client/telemetry.ts)。

# Security

Please report security issues privately through GitHub's private vulnerability reporting:

https://github.com/kissfirembx/dsh-skill-map/security/advisories/new

Include the affected plugin version, the DSH version, steps to reproduce, and the possible impact.
