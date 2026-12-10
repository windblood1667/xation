package kernel

import "fmt"

func userError(subject, reason, next string) string {
	return fmt.Sprintf("%s：%s。下一步：%s", subject, reason, next)
}

type ManifestError struct {
	Field  string
	Reason string
}

func (e *ManifestError) Error() string {
	return userError("清单字段 "+e.Field, e.Reason, "检查插件清单里的该字段")
}

type DependencyError struct {
	Plugin     string
	Capability string
	Reason     string
}

func (e *DependencyError) Error() string {
	return userError(
		fmt.Sprintf("插件 %s 依赖 %s", e.Plugin, e.Capability),
		e.Reason,
		"检查提供者是否已安装且版本范围匹配",
	)
}

type ContractError struct {
	Capability string
	Reason     string
}

func (e *ContractError) Error() string {
	return userError("能力 "+e.Capability, e.Reason, "检查能力名与版本范围")
}
