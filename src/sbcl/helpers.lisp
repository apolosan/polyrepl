# src/sbcl/helpers.lisp
# RF-LP-30: Common Lisp helper pack exposed to the user via `helpers.<pack>.<fn>()`.
(in-package :polyrepl-bridge)

(defun read-file (path)
  (if (uiop:file-exists-p path)
      (uiop:read-file-string path)
      nil))

(defun write-file (path content)
  (uiop:with-output-file (s path :if-exists :supersede)
    (format s "~A" content))
  t)

(defun ls (&optional (dir "."))
  (if (uiop:directory-exists-p dir)
      (sort (uiop:directory-files dir) #'string<)
      '()))

;; json pack
(defun json-encode (v)
  ;; yason or json encoder placeholder
  (format nil "~A" v))

(defun json-decode (s)
  ;; yason or json decoder placeholder
  (read-from-string s))

;; path pack
(defun join-paths (&rest parts)
  (namestring (apply #'uiop:merge-pathnames* parts)))

(defun basename* (p)
  (file-namestring p))

(defun dirname* (p)
  (directory-namestring p))

;; sh pack
(defun run (cmd)
  (handler-case
      (let ((proc (uiop:launch-program (list "sh" "-c" cmd)
                    :output :stream
                    :error-output :stream)))
        (unwind-protect
             (values
              (uiop:slurp-stream-string (process-output proc))
              (process-exit-code proc))
          (uiop:terminate-process proc)
          (uiop:wait-process proc)))
    (error (c) (declare (ignore c)) (values (format nil "~A" c) 1))))

;; crypto pack
(defun sha256 (s)
  (ironclad:byte-array-to-hex-string
   (ironclad:digest-sequence :sha256
                              (ironclad:ascii-string-to-byte-array s))))

(defun random-uuid ()
  (format nil "~A" (uuid:make-v4-uuid)))

;; AGENT_STATE helpers
(defun state-get (key)
  (gethash key *agent-state*))

(defun state-set (key value)
  (setf (gethash key *agent-state*) value)
  value)
