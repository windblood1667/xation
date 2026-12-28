package wire

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
)

const (
	ProtocolVersion = 1
	maxFrameSize    = 16 << 20
)

type Binding struct {
	Address string `json:"address"`
	Token   string `json:"token"`
}

type Message struct {
	Type         string             `json:"type"`
	Protocol     int                `json:"protocol,omitempty"`
	Name         string             `json:"name,omitempty"`
	Version      string             `json:"version,omitempty"`
	Provides     map[string]string  `json:"provides,omitempty"`
	Requires     map[string]string  `json:"requires,omitempty"`
	Listen       string             `json:"listen,omitempty"`
	Token        string             `json:"token,omitempty"`
	Bindings     map[string]Binding `json:"bindings,omitempty"`
	ID           string             `json:"id,omitempty"`
	Method       string             `json:"method,omitempty"`
	Payload      json.RawMessage    `json:"payload,omitempty"`
	Reason       string             `json:"reason,omitempty"`
	IdleRetireMs int64              `json:"idleRetireMs,omitempty"`
}

func WriteMessage(w io.Writer, message Message) error {
	payload, err := json.Marshal(message)
	if err != nil {
		return fmt.Errorf("消息无法编码：%v。下一步：检查字段类型", err)
	}
	if len(payload) > maxFrameSize {
		return fmt.Errorf("消息太大（%d 字节）。下一步：把它拆成多条消息", len(payload))
	}

	var header [4]byte
	binary.BigEndian.PutUint32(header[:], uint32(len(payload)))

	if _, err := w.Write(header[:]); err != nil {
		return err
	}
	_, err = w.Write(payload)
	return err
}

func ReadMessage(r io.Reader) (Message, error) {
	var header [4]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return Message{}, err
	}

	size := binary.BigEndian.Uint32(header[:])
	if size > maxFrameSize {
		return Message{}, fmt.Errorf("帧太大（%d 字节）。下一步：检查对端是否说同一种分帧格式", size)
	}

	payload := make([]byte, size)
	if _, err := io.ReadFull(r, payload); err != nil {
		return Message{}, err
	}

	var message Message
	if err := json.Unmarshal(payload, &message); err != nil {
		return Message{}, fmt.Errorf("消息不是合法 JSON：%v。下一步：检查对端的编码", err)
	}

	return message, nil
}
