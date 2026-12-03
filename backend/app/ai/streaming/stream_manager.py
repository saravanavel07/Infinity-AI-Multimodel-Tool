import threading
import uuid


class StreamManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active: dict[str, str] = {}

    def acquire_slot(self, user_id: str, conversation_id: str) -> str:
        key = f"{user_id}:{conversation_id}"
        with self._lock:
            if key in self._active:
                raise RuntimeError("A response is already generating for this conversation.")
            req_id = f"req_{uuid.uuid4().hex[:12]}"
            self._active[key] = req_id
            return req_id

    def release_slot(self, user_id: str, conversation_id: str, request_id: str) -> None:
        key = f"{user_id}:{conversation_id}"
        with self._lock:
            if self._active.get(key) == request_id:
                self._active.pop(key, None)


stream_manager = StreamManager()
