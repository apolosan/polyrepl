; src/sbcl/bridge.lisp
; Persistent Common Lisp execution bridge used by sbclRepl.
(require :asdf)
(require :sb-posix)
(require :sb-bsd-sockets)   ; RF-CONF-08: AF_UNIX client for the MCP broker channel
(defpackage polyrepl-bridge (:use :cl))
(in-package :polyrepl-bridge)

(defconstant +sentinel-prefix+ "LISPREPL")
(defvar *agent-state* (make-hash-table :test #'equal))
; Canonical cross-backend name: AGENT_STATE and *agent-state* share one table.
(define-symbol-macro AGENT_STATE *agent-state*)
(defparameter +state-dropped+ :polyrepl-state-value-not-json-safe)

; RF-NMCP-017: native MCP surface for Common Lisp — one-shot CLI, same JSON
; protocol as the host-call channel (Lisp cannot continue a running turn).
(defparameter *mcp-cli*
  (let ((candidates (list (merge-pathnames "../mcp/cli.js" *load-truename*)
                          (merge-pathnames "../mcp/cli.ts" *load-truename*))))
    (or (find-if #'probe-file candidates) (first candidates))))

(defun %mcp-run (args)
  (handler-case
      (with-output-to-string (out)
        (uiop:run-program (cons "bun" (cons (namestring *mcp-cli*) args))
                          :output out :error-output nil :ignore-error-status t))
    (error (e)
      (format nil "{\"ok\":false,\"error\":\"~A\",\"error_class\":\"rpc\"}" e))))

; --- RF-CONF-08: Unix-socket channel -----------------------------------------
; One connection per SBCL session, one request in flight. The frame is NDJSON produced by
; the SAME json-encode used for AGENT_STATE, so control characters (newlines included) are
; escaped and a frame can never span two lines.
(defvar *mcp-sock* nil)
(defvar *mcp-id* 0)

(defun %mcp-env (name)
  (or (sb-ext:posix-getenv name) ""))

;; RF-CONF-15: the token file next to the socket is the CHANNEL CONTRACT: the broker
;; that owns the socket publishes its token there, so a client always speaks to the
;; owner even when the environment copy is stale (a broker that outlived the host).
(defun %mcp-token (path)
  (if (plusp (length path))
      (let ((file (concatenate 'string path ".token")))
        (if (probe-file file)
            (handler-case
                (let ((token (string-trim '(#\Space #\Tab #\Newline #\Return)
                                          (with-open-file (in file :direction :input)
                                            (read-line in nil "")))))
                  (if (plusp (length token))
                      token
                      (%mcp-env "POLYREPL_MCP_SOCK_TOKEN")))
              (error () (%mcp-env "POLYREPL_MCP_SOCK_TOKEN")))
            (%mcp-env "POLYREPL_MCP_SOCK_TOKEN")))
      (%mcp-env "POLYREPL_MCP_SOCK_TOKEN")))
(defun mcp-frame (kind &key server tool args)
  (let ((frame (make-hash-table :test 'equal))
        (turn (make-hash-table :test 'equal)))
    (incf *mcp-id*)
    (setf (gethash "id" frame) *mcp-id*
          (gethash "token" frame) (%mcp-token (%mcp-env "POLYREPL_MCP_SOCK"))
          (gethash "kind" frame) kind)
    (when server (setf (gethash "server" frame) server))
    (when tool (setf (gethash "tool" frame) tool))
    (when args
      (setf (gethash "args" frame)
            (handler-case (json-decode args) (error () (make-hash-table :test 'equal)))))
    (setf (gethash "id" turn) (%mcp-env "POLYREPL_MCP_TURN_ID")
          (gethash "dir" turn) (%mcp-env "POLYREPL_MCP_TURN_DIR")
          (gethash "turn" frame) turn)
    (json-encode frame)))

(defun %mcp-socket-call (payload)
  (let ((path (%mcp-env "POLYREPL_MCP_SOCK")))
    (when (and (plusp (length path))
               (not (string= (%mcp-env "POLYREPL_MCP_SOCKET") "0")))
      (handler-case
          (progn
            (unless (and *mcp-sock* (open-stream-p *mcp-sock*))
              (let ((socket (make-instance 'sb-bsd-sockets:local-socket :type :stream)))
                (sb-bsd-sockets:socket-connect socket path)
                ;; One stream per CONNECTION, reused across calls: creating it per call
                ;; leaks half-closed streams and exhausts fds over a long session.
                (setf *mcp-sock*
                      (sb-bsd-sockets:socket-make-stream
                       socket :input t :output t :element-type 'character :buffering :line))))
            (write-line payload *mcp-sock*)
            (finish-output *mcp-sock*)
            (read-line *mcp-sock* nil nil))
        (error ()
          (ignore-errors (close *mcp-sock*))
          (setf *mcp-sock* nil)
          nil)))))

(defun %mcp-dispatch (payload cli-args)
  ;; RF-CONF-08c: a channel-level rejection (e.g. "invalid channel token") is a channel
  ;; FAILURE, not an answer: degrade to the CLI instead of surfacing the raw error.
  (let ((reply (%mcp-socket-call payload)))
    (if (and reply (not (search "channel_protocol" reply)))
        reply
        (%mcp-run cli-args))))          ; CLI fallback (by design, not an error)

(defun mcp-servers () (%mcp-dispatch (mcp-frame "mcp_servers") '("servers")))
(defun mcp-tools (server)
  (%mcp-dispatch (mcp-frame "mcp_tools" :server server) (list "tools" server)))
(defun mcp-call (server tool &optional (args "{}"))
  (%mcp-dispatch (mcp-frame "mcp_call" :server server :tool tool :args args)
                 (list "call" server tool args)))

; RF-NMCP-027: `mcp:call/servers/tools` parity with Lua/Python/JS. A Facade over the free
; functions above: same dispatch, same RF-NMCP-020 slot. A hash-table args is JSON-encoded.
(defpackage :mcp (:use :cl) (:export #:call #:servers #:tools))
(defun mcp:call (server tool &optional (args "{}"))
  (polyrepl-bridge::mcp-call server tool
                             (if (stringp args) args (polyrepl-bridge::json-encode args))))
(defun mcp:servers () (polyrepl-bridge::mcp-servers))
(defun mcp:tools (server) (polyrepl-bridge::mcp-tools server))

(defun base64-decode-string (input)
  (let ((alphabet "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")
        (buffer 0) (bits 0) (bytes '()))
    (loop for ch across input
          unless (char= ch #\=)
            do (let ((value (position ch alphabet)))
                 (when value
                   (setf buffer (logior (ash buffer 6) value)
                         bits (+ bits 6))
                   (when (>= bits 8)
                     (decf bits 8)
                     (push (ldb (byte 8 bits) buffer) bytes)))))
    (sb-ext:octets-to-string
     (coerce (nreverse bytes) '(vector (unsigned-byte 8)))
     :external-format :utf-8)))

(defun decode-code (payload)
  (if (and (>= (length payload) 4) (string= payload "b64:" :end1 4))
      (base64-decode-string (subseq payload 4))
      payload))

(defun safe-eval (expr)
  ;; RF-LP-PARSE-LENIENT: parse the input form-by-form so a per-form reader
  ;; or eval error on one form does not discard earlier successful forms or
  ;; their printed output. Collect the last successful eval result plus the
  ;; captured stdout/stderr, and report any per-form error message at the
  ;; end. A bare top-level condition (e.g., the input could not even be
  ;; opened as a string) is still surfaced as the single error string.
  (let ((captured (make-string-output-stream))
        (result nil)
        (errors '()))
    (handler-case
        (let ((*standard-output* captured) (*error-output* captured))
          (with-input-from-string (stream expr)
            (loop for form = (handler-case (read stream nil :eof)
                               (error (c)
                                 (push (format nil "~A" c) errors)
                                 :polyrepl-skip))
                  until (eq form :eof)
                  do (unless (eq form :polyrepl-skip)
                       (handler-case (setf result (eval form))
                         (error (c) (push (format nil "~A" c) errors))))))
          (let ((output (get-output-stream-string captured)))
            (cond
              (errors
               (values nil
                       (concatenate 'string
                                    output
                                    (format nil "~{~A~^; ~}" (nreverse errors)))))
              (t
               (values (concatenate 'string
                                    output
                                    (format nil "~A" result))
                       nil)))))
      (error (condition)
        (values nil (format nil "~A" condition))))))

(defun emit (nonce kind payload)
  (let ((safe (with-output-to-string (out)
                (loop for ch across payload
                      do (case ch
                           (#\Newline (write-string "\\n" out))
                           (#\Return (write-string "\\r" out))
                           (t (write-char ch out)))))))
    (setf safe (with-output-to-string (out)
                 (loop for i from 0 below (length safe)
                       do (if (and (char= (char safe i) #\>)
                                   (< (1+ i) (length safe))
                                   (char= (char safe (1+ i)) #\>))
                              (progn (write-string "> >" out) (incf i))
                              (write-char (char safe i) out)))))
    (format t "<<~A:~A:~A:~A>>~%" +sentinel-prefix+ nonce kind safe)
    (force-output t)))

(defun read-line-or-nil ()
  (read-line *standard-input* nil nil))

(defun load-helpers ()
  (let* ((script-dir (or *load-truename* *default-pathname-defaults*))
         (helper-path (make-pathname :defaults script-dir :name "helpers" :type "lisp")))
    (unless (probe-file helper-path)
      (error "Required SBCL helper module not found: ~A" helper-path))
    (load helper-path :verbose nil :print nil)))

(defun snapshot-path ()
  (or (sb-ext:posix-getenv "POLYREPL_AGENT_STATE_PATH") ""))

(defun json-compatible-copy (value &optional (depth 0))
  (cond
    ((> depth 32) +state-dropped+)
    ((or (stringp value) (integerp value) (null value) (eq value t)
         (eq value :true) (eq value :false)) value)
    ((floatp value)
     (if (handler-case
             (and (= value value)
                  (<= (- most-positive-double-float) value most-positive-double-float))
           (error () nil))
         value
         +state-dropped+))
    ((hash-table-p value)
     (let ((out (make-hash-table :test 'equal)))
       (maphash (lambda (key item)
                  (let ((cleaned (json-compatible-copy item (1+ depth))))
                    (unless (eq cleaned +state-dropped+)
                      (setf (gethash (if (stringp key) key (princ-to-string key)) out) cleaned))))
                value)
       out))
    ((and (vectorp value) (not (stringp value)))
     (coerce (loop for item across value
                   for cleaned = (json-compatible-copy item (1+ depth))
                   unless (eq cleaned +state-dropped+) collect cleaned)
             'vector))
    ((and (consp value) (listp value))
     (loop for item in value
           for cleaned = (json-compatible-copy item (1+ depth))
           unless (eq cleaned +state-dropped+) collect cleaned))
    (t +state-dropped+)))

(defun state-data-from-document (document)
  (if (and (hash-table-p document)
           (numberp (gethash "version" document))
           (gethash "backend" document)
           (gethash "created_at" document)
           (hash-table-p (gethash "data" document)))
      (gethash "data" document)
      document))

(defun read-shared-agent-state (path)
  (let ((empty (make-hash-table :test 'equal)))
    (when (and (not (string= path "")) (probe-file path))
      (handler-case
          (let* ((document (json-decode (read-file path)))
                 (data (state-data-from-document document)))
            (when (hash-table-p data)
              (maphash (lambda (key value) (setf (gethash key empty) value)) data)))
        (error (condition)
          (format *error-output* "[lisprepl] ignoring corrupt shared AGENT_STATE: ~A~%" condition))))
    empty))

(defun acquire-state-lock (lock-dir)
  (let ((deadline (+ (get-internal-real-time) (* 15 internal-time-units-per-second))))
    (loop
      (handler-case
          (progn (sb-posix:mkdir lock-dir #o700) (return-from acquire-state-lock t))
        (error (condition)
          (if (probe-file lock-dir)
              (progn
                (let ((mtime (ignore-errors (file-write-date lock-dir))))
                  (when (and mtime (> (- (get-universal-time) mtime) 120))
                    (ignore-errors (sb-posix:rmdir lock-dir))))
                (when (>= (get-internal-real-time) deadline)
                  (error "timed out waiting for AGENT_STATE lock: ~A" lock-dir))
                (sleep 0.025))
              (error condition)))))))

(defun restore-agent-state ()
  (let* ((path (snapshot-path))
         (data (read-shared-agent-state path)))
    (clrhash *agent-state*)
    (maphash (lambda (key value) (setf (gethash key *agent-state*) value)) data)))

(defun refresh-agent-state ()
  ;; RF-XLANG-03: fill ONLY missing keys so a key another REPL wrote while this
  ;; pooled session was alive becomes visible without clobbering local values.
  (let* ((path (snapshot-path))
         (data (read-shared-agent-state path)))
    (maphash (lambda (key value)
               (multiple-value-bind (existing present)
                   (gethash key *agent-state*)
                 (declare (ignore existing))
                 (unless present
                   (setf (gethash key *agent-state*) value))))
             data)))

(defun persist-agent-state ()
  (let ((path (snapshot-path)))
    (when (not (string= path ""))
      (let ((lock-dir (concatenate 'string path ".lock")))
        (handler-case
            (progn
              (ensure-directories-exist path)
              (acquire-state-lock lock-dir)
              (unwind-protect
                   (let* ((temporary (concatenate 'string path "." (random-uuid) ".tmp"))
                          (merged (read-shared-agent-state path))
                          (local (json-compatible-copy *agent-state*)))
                     (when (hash-table-p local)
                       (maphash (lambda (key value) (setf (gethash key merged) value)) local))
                     (with-open-file (stream temporary :direction :output :if-exists :supersede
                                                          :external-format :utf-8)
                       (write-string (json-encode merged) stream)
                       (terpri stream))
                     (ignore-errors (sb-posix:chmod temporary #o600))
                     (uiop:rename-file-overwriting-target temporary path)
                     nil)
                (ignore-errors (sb-posix:rmdir lock-dir))))
          (error (condition)
            (format nil "AGENT_STATE persistence failed: ~A" condition)))))))

(defun split-frame (raw)
  (let ((space (position #\Space raw)))
    (if space
        (values (subseq raw 0 space) (subseq raw (1+ space)))
        (values raw ""))))

(defun main ()
  (load-helpers)
  (restore-agent-state)
  (loop for raw = (read-line-or-nil)
        while raw
        do (multiple-value-bind (nonce payload) (split-frame raw)
             (unless (string= nonce "")
               (refresh-agent-state)
               (multiple-value-bind (result condition) (safe-eval (decode-code payload))
                 (let ((save-error (persist-agent-state)))
                   (cond
                     (save-error (emit nonce "ERR" save-error))
                     (condition (emit nonce "ERR" condition))
                     (t (emit nonce "OK" result)))))))))

(main)
